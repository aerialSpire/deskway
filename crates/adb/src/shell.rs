//! Shell commands. `shell,v2` carries stdout, stderr and the exit status as separate packets
//! (one id byte, a little-endian u32 length, the data); `exec:` is the raw stdout only, for
//! binary output.

use std::io::{self, Read, Write};
use std::time::Duration;

use anyhow::{bail, ensure, Context, Result};

use crate::server::Device;
use crate::stream::{Limit, Stopper, Stream, COMMAND_TIME, TRANSFER_STALL};

const ID_STDIN: u8 = 0;
const ID_STDOUT: u8 = 1;
const ID_STDERR: u8 = 2;
const ID_EXIT: u8 = 3;
const ID_CLOSE_STDIN: u8 = 4;
/// adbd sends at most its buffer size per packet; anything far larger is a broken stream.
const MAX_PACKET: usize = 1 << 20;
/// How much of a command's input goes in one packet.
const STDIN_CHUNK: usize = 64 << 10;
/// Collected output larger than this is refused rather than held in memory.
pub(crate) const MAX_OUTPUT: usize = 64 << 20;

pub(crate) fn encode_packet(id: u8, data: &[u8]) -> Vec<u8> {
    let mut packet = Vec::with_capacity(5 + data.len());
    packet.push(id);
    packet.extend_from_slice(&(data.len() as u32).to_le_bytes());
    packet.extend_from_slice(data);
    packet
}

/// The next packet, or `None` when the stream ends between packets.
fn read_packet(r: &mut impl Read) -> Result<Option<(u8, Vec<u8>)>> {
    let mut header = [0u8; 5];
    match r.read_exact(&mut header[..1]) {
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        result => result?,
    }
    r.read_exact(&mut header[1..])?;
    let length = u32::from_le_bytes(header[1..].try_into().unwrap()) as usize;
    ensure!(length <= MAX_PACKET, "shell packet of {length} bytes");
    let mut data = vec![0u8; length];
    r.read_exact(&mut data)?;
    Ok(Some((header[0], data)))
}

#[derive(Debug, PartialEq, Eq)]
pub enum ShellEvent {
    Stdout(Vec<u8>),
    Stderr(Vec<u8>),
    Exit(u8),
}

/// The next event of a shell stream; an error when it ends without an exit status (the device
/// went away, or its adbd has no `shell_v2`, which came with Android 7).
fn next_event(r: &mut impl Read) -> Result<ShellEvent> {
    loop {
        match read_packet(r)? {
            Some((ID_STDOUT, data)) => return Ok(ShellEvent::Stdout(data)),
            Some((ID_STDERR, data)) => return Ok(ShellEvent::Stderr(data)),
            Some((ID_EXIT, data)) => return Ok(ShellEvent::Exit(data.first().copied().unwrap_or(255))),
            Some(_) => continue,
            None => bail!("the shell ended without an exit status"),
        }
    }
}

/// A running shell command.
pub struct ShellProcess {
    stream: Stream,
}

impl ShellProcess {
    /// The next output or the exit status; after `Exit` the stream is over.
    pub fn next_event(&mut self) -> Result<ShellEvent> {
        next_event(&mut self.stream)
    }

    /// A handle that ends the command from another thread: closing the connection makes adbd
    /// hang up on the process.
    pub fn stopper(&self) -> Result<Stopper> {
        Ok(self.stream.stopper()?)
    }
}

#[derive(Debug)]
pub struct ShellOutput {
    pub status: u8,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

impl ShellOutput {
    pub fn success(&self) -> bool {
        self.status == 0
    }

    pub fn stdout_text(&self) -> String {
        String::from_utf8_lossy(&self.stdout).into_owned()
    }

    /// Fails unless the command exited with 0, with its stderr (or stdout) as the reason.
    pub(crate) fn checked(self, what: &str) -> Result<ShellOutput> {
        if self.success() {
            return Ok(self);
        }
        let reason = if self.stderr.is_empty() { &self.stdout } else { &self.stderr };
        bail!("{what} failed with status {}: {}", self.status, String::from_utf8_lossy(reason).trim());
    }
}

fn collect(r: &mut impl Read) -> Result<ShellOutput> {
    let (mut stdout, mut stderr) = (Vec::new(), Vec::new());
    loop {
        match next_event(r)? {
            ShellEvent::Stdout(data) => stdout.extend_from_slice(&data),
            ShellEvent::Stderr(data) => stderr.extend_from_slice(&data),
            ShellEvent::Exit(status) => return Ok(ShellOutput { status, stdout, stderr }),
        }
        ensure!(stdout.len() + stderr.len() <= MAX_OUTPUT, "shell output over {MAX_OUTPUT} bytes");
    }
}

/// Sends `input` as stdin, then its end.
fn feed(w: &mut impl Write, input: &mut dyn Read) -> Result<()> {
    let mut chunk = vec![0u8; STDIN_CHUNK];
    loop {
        match input.read(&mut chunk)? {
            0 => return Ok(w.write_all(&encode_packet(ID_CLOSE_STDIN, &[]))?),
            n => w.write_all(&encode_packet(ID_STDIN, &chunk[..n]))?,
        }
    }
}

impl Device {
    /// Runs `command` (a shell command line; quote arguments with [`crate::quote`]) to the end,
    /// at most [`COMMAND_TIME`].
    pub fn shell(&self, command: &str) -> Result<ShellOutput> {
        self.shell_within(command, COMMAND_TIME)
    }

    /// Runs `command` to the end, at most `time`.
    pub fn shell_within(&self, command: &str, time: Duration) -> Result<ShellOutput> {
        collect(&mut self.open_shell(command, Limit::Total(time))?)
    }

    /// Runs `command` to the end with `input` as its stdin, however long that takes to send.
    pub fn shell_fed(&self, command: &str, input: &mut dyn Read) -> Result<ShellOutput> {
        let mut stream = self.open_shell(command, Limit::Stall(TRANSFER_STALL))?;
        feed(&mut stream, input)?;
        collect(&mut stream)
    }

    /// Starts `command` and returns at once. It ends after `time`, or with the process when none
    /// is given.
    pub fn spawn_shell(&self, command: &str, time: Option<Duration>) -> Result<ShellProcess> {
        Ok(ShellProcess { stream: self.open_shell(command, time.map_or(Limit::Quiet, Limit::Total))? })
    }

    fn open_shell(&self, command: &str, limit: Limit) -> Result<Stream> {
        self.open(&format!("shell,v2,raw:{command}"), limit)
    }

    /// The raw stdout of `command`, byte for byte (no status, no stderr).
    pub(crate) fn exec(&self, command: &str) -> Result<Vec<u8>> {
        let mut stream = self.exec_stream(command, Limit::Total(COMMAND_TIME))?;
        let mut stdout = Vec::new();
        (&mut stream).take(MAX_OUTPUT as u64 + 1).read_to_end(&mut stdout).context("exec")?;
        ensure!(stdout.len() <= MAX_OUTPUT, "exec output over {MAX_OUTPUT} bytes");
        Ok(stdout)
    }

    /// The raw stdin and stdout of `command`.
    pub(crate) fn exec_stream(&self, command: &str, limit: Limit) -> Result<Stream> {
        self.open(&format!("exec:{command}"), limit)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packets_are_id_length_and_data() {
        assert_eq!(encode_packet(ID_STDIN, b"ab"), [0, 2, 0, 0, 0, b'a', b'b']);
        assert_eq!(encode_packet(ID_CLOSE_STDIN, b""), [4, 0, 0, 0, 0]);
        let mut stream = &[1u8, 3, 0, 0, 0, b'o', b'u', b't', 3, 1, 0, 0, 0, 7][..];
        assert_eq!(read_packet(&mut stream).unwrap(), Some((ID_STDOUT, b"out".to_vec())));
        assert_eq!(read_packet(&mut stream).unwrap(), Some((ID_EXIT, vec![7])));
        assert_eq!(read_packet(&mut stream).unwrap(), None);
        assert!(read_packet(&mut &[1u8, 3, 0][..]).is_err(), "cut in the header");
        assert!(read_packet(&mut &[1u8, 3, 0, 0, 0, b'o'][..]).is_err(), "cut in the data");
        assert!(read_packet(&mut &[1u8, 0, 0, 0, 0x10][..]).is_err(), "too large");
    }

    #[test]
    fn output_is_collected_until_the_exit_status() {
        let mut stream = Vec::new();
        for (id, data) in [(ID_STDOUT, &b"hello "[..]), (ID_STDERR, b"warn"), (5, b"ignored"), (ID_STDOUT, b"world"), (ID_EXIT, &[2])] {
            stream.extend(encode_packet(id, data));
        }
        stream.extend(encode_packet(ID_STDOUT, b"after exit"));
        let output = collect(&mut &stream[..]).unwrap();
        assert_eq!((output.status, &output.stdout[..], &output.stderr[..]), (2, &b"hello world"[..], &b"warn"[..]));
        let error = output.checked("thing").unwrap_err();
        assert_eq!(error.to_string(), "thing failed with status 2: warn");
    }

    #[test]
    fn input_is_sent_in_packets_and_ended() {
        let mut sent = Vec::new();
        feed(&mut sent, &mut &[7u8; STDIN_CHUNK + 1][..]).unwrap();
        let mut r = &sent[..];
        let packets: Vec<_> = std::iter::from_fn(|| read_packet(&mut r).unwrap()).map(|(id, data)| (id, data.len())).collect();
        assert_eq!(packets, [(ID_STDIN, STDIN_CHUNK), (ID_STDIN, 1), (ID_CLOSE_STDIN, 0)]);
    }

    #[test]
    fn a_stream_without_an_exit_status_is_an_error() {
        let stream = encode_packet(ID_STDOUT, b"partial");
        assert!(collect(&mut &stream[..]).is_err());
    }
}
