//! A small blocking D-Bus client: method calls to the desktop's own buses and their answers,
//! which is all the accessibility tree needs (`accessibility`). The host has no async runtime,
//! so the D-Bus crates, built on one, are not used.
//!
//! Calls are sent and awaited apart, so many can be on their way at once.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::os::linux::net::SocketAddrExt;
use std::os::unix::net::{SocketAddr, UnixStream};
use std::time::{Duration, Instant};

use anyhow::{bail, ensure, Context, Result};

/// A message larger than this is refused.
const MESSAGE_MAX: usize = 16 << 20;
/// How long an answer may take: the program asked may be busy or hung.
const ANSWER: Duration = Duration::from_secs(3);

/// A value of an answer, as far as anything here asks for it.
#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    Text(String),
    Int(i64),
    Float(f64),
    /// An array or a structure.
    List(Vec<Value>),
}

impl Value {
    pub fn text(&self) -> Option<&str> {
        match self {
            Value::Text(s) => Some(s),
            _ => None,
        }
    }

    pub fn int(&self) -> Option<i64> {
        match self {
            Value::Int(n) => Some(*n),
            _ => None,
        }
    }

    pub fn list(&self) -> &[Value] {
        match self {
            Value::List(items) => items,
            _ => &[],
        }
    }
}

/// An argument of a call.
pub enum Arg<'a> {
    Text(&'a str),
    Int(i32),
    Uint(u32),
    /// A boolean inside a variant (a property's new value).
    BoolVariant(bool),
    FloatVariant(f64),
}

impl Arg<'_> {
    fn signature(&self) -> char {
        match self {
            Arg::Text(_) => 's',
            Arg::Int(_) => 'i',
            Arg::Uint(_) => 'u',
            Arg::BoolVariant(_) | Arg::FloatVariant(_) => 'v',
        }
    }
}

/// Writes values in the protocol's little-endian form, aligned from the start of `0`.
#[derive(Default)]
struct Writer(Vec<u8>);

impl Writer {
    fn align(&mut self, to: usize) {
        self.0.resize(self.0.len().next_multiple_of(to), 0);
    }

    fn u32(&mut self, v: u32) {
        self.align(4);
        self.0.extend(v.to_le_bytes());
    }

    fn text(&mut self, s: &str) {
        self.u32(s.len() as u32);
        self.0.extend(s.as_bytes());
        self.0.push(0);
    }

    fn signature(&mut self, s: &str) {
        self.0.push(s.len() as u8);
        self.0.extend(s.as_bytes());
        self.0.push(0);
    }

    fn arg(&mut self, arg: &Arg) {
        match arg {
            Arg::Text(s) => self.text(s),
            Arg::Int(v) => self.u32(*v as u32),
            Arg::Uint(v) => self.u32(*v),
            Arg::BoolVariant(v) => {
                self.signature("b");
                self.u32(u32::from(*v));
            }
            Arg::FloatVariant(v) => {
                self.signature("d");
                self.align(8);
                self.0.extend(v.to_le_bytes());
            }
        }
    }
}

/// Reads values of a message, aligned from its start. Every length is checked: the message
/// comes from another program.
struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl<'a> Reader<'a> {
    fn align(&mut self, to: usize) {
        self.at = self.at.next_multiple_of(to);
    }

    fn take(&mut self, n: usize) -> Result<&'a [u8]> {
        let part = self.at.checked_add(n).and_then(|end| self.bytes.get(self.at..end)).context("a D-Bus message ended early")?;
        self.at += n;
        Ok(part)
    }

    fn fixed<const N: usize>(&mut self) -> Result<[u8; N]> {
        self.align(N);
        Ok(self.take(N)?.try_into().expect("N bytes"))
    }

    fn u32(&mut self) -> Result<u32> {
        Ok(u32::from_le_bytes(self.fixed()?))
    }

    fn text(&mut self, len: usize) -> Result<String> {
        let s = String::from_utf8_lossy(self.take(len)?).into_owned();
        self.take(1)?;
        Ok(s)
    }

    fn signature(&mut self) -> Result<String> {
        let len = usize::from(self.take(1)?[0]);
        self.text(len)
    }

    /// The values of `signature`, at most `depth` deep.
    fn values(&mut self, signature: &str, depth: u32) -> Result<Vec<Value>> {
        let mut rest = signature;
        let mut out = Vec::new();
        while !rest.is_empty() {
            let (one, tail) = rest.split_at(first_type(rest)?);
            out.push(self.value(one, depth)?);
            rest = tail;
        }
        Ok(out)
    }

    fn value(&mut self, signature: &str, depth: u32) -> Result<Value> {
        ensure!(depth > 0, "a D-Bus value is nested too deeply");
        let inner = |s: &'_ str| s[1..s.len() - 1].to_string();
        Ok(match signature.as_bytes()[0] {
            b'y' => Value::Int(self.take(1)?[0].into()),
            b'n' => Value::Int(i16::from_le_bytes(self.fixed()?).into()),
            b'q' => Value::Int(u16::from_le_bytes(self.fixed()?).into()),
            b'i' => Value::Int(i32::from_le_bytes(self.fixed()?).into()),
            b'b' | b'u' | b'h' => Value::Int(self.u32()?.into()),
            b'x' | b't' => Value::Int(i64::from_le_bytes(self.fixed()?)),
            b'd' => Value::Float(f64::from_le_bytes(self.fixed()?)),
            b's' | b'o' => {
                let len = self.u32()? as usize;
                Value::Text(self.text(len)?)
            }
            b'g' => Value::Text(self.signature()?),
            b'v' => {
                let signature = self.signature()?;
                ensure!(first_type(&signature)? == signature.len(), "a variant holds one value");
                self.value(&signature, depth - 1)?
            }
            b'(' | b'{' => {
                // An empty one takes no bytes: an array of them would never end.
                ensure!(signature.len() > 2, "an empty D-Bus structure");
                self.align(8);
                Value::List(self.values(&inner(signature), depth - 1)?)
            }
            _ => {
                // An array: `first_type` let nothing else through.
                let item = &signature[1..];
                let len = self.u32()? as usize;
                self.align(alignment(item));
                let end = self.at.checked_add(len).filter(|&end| end <= self.bytes.len()).context("a D-Bus array is longer than its message")?;
                let mut items = Vec::new();
                while self.at < end {
                    items.push(self.value(item, depth - 1)?);
                }
                Value::List(items)
            }
        })
    }
}

fn alignment(signature: &str) -> usize {
    match signature.as_bytes()[0] {
        b'y' | b'g' | b'v' => 1,
        b'n' | b'q' => 2,
        b'x' | b't' | b'd' | b'(' | b'{' => 8,
        _ => 4,
    }
}

/// How long the first complete type of `signature` is.
fn first_type(signature: &str) -> Result<usize> {
    let mut open = 0usize;
    for (i, c) in signature.bytes().enumerate() {
        match c {
            b'a' => continue,
            b'(' | b'{' => open += 1,
            b')' | b'}' => open = open.checked_sub(1).context("an unbalanced D-Bus signature")?,
            b'y' | b'b' | b'n' | b'q' | b'i' | b'u' | b'x' | b't' | b'd' | b's' | b'o' | b'g' | b'v' | b'h' => {}
            _ => bail!("an unknown D-Bus type"),
        }
        if open == 0 {
            return Ok(i + 1);
        }
    }
    bail!("an incomplete D-Bus signature")
}

/// An object of a program on a bus.
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
pub struct Object {
    pub bus_name: String,
    pub path: String,
}

impl Object {
    pub fn new(bus_name: &str, path: &str) -> Object {
        Object { bus_name: bus_name.into(), path: path.into() }
    }
}

/// A method of an interface.
#[derive(Clone, Copy, Debug)]
pub struct Method(pub &'static str, pub &'static str);

/// A call on its way: what `Bus::answer` takes.
#[must_use]
pub struct Sent(u32);

/// A call the other side answered with an error, or could not take.
#[derive(Debug)]
pub struct Refused(pub String);

impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Refused {}

type Answer = std::result::Result<Vec<Value>, Refused>;

/// A connection to a message bus.
pub struct Bus {
    stream: UnixStream,
    /// When its last answer is due, however many calls there are.
    until: Instant,
    serial: u32,
    /// Answers read while another was waited for.
    answers: HashMap<u32, Answer>,
}

impl Bus {
    /// Connects to a bus of this computer, to be done with it by `until`, and says who we are.
    pub fn connect(address: &str, until: Instant) -> Result<Bus> {
        let stream = UnixStream::connect_addr(&socket_address(address)?).context("connect to the message bus")?;
        stream.set_write_timeout(Some(ANSWER))?;
        let mut bus = Bus { stream, until, serial: 0, answers: HashMap::new() };
        bus.authenticate()?;
        let hello = bus.send(&Object::new("org.freedesktop.DBus", "/org/freedesktop/DBus"), Method("org.freedesktop.DBus", "Hello"), &[])?;
        bus.answer(hello)?;
        Ok(bus)
    }

    /// By the socket's user, which the bus sees for itself.
    fn authenticate(&mut self) -> Result<()> {
        let uid = unsafe { libc::getuid() }.to_string();
        let hex: String = uid.bytes().map(|b| format!("{b:02x}")).collect();
        self.stream.write_all(format!("\0AUTH EXTERNAL {hex}\r\n").as_bytes())?;
        self.stream.set_read_timeout(Some(ANSWER))?;
        let mut line = Vec::new();
        while !line.ends_with(b"\r\n") {
            let mut byte = [0];
            self.stream.read_exact(&mut byte).context("the message bus did not answer")?;
            line.push(byte[0]);
            ensure!(line.len() < 512, "not a message bus");
        }
        ensure!(line.starts_with(b"OK "), "the message bus refused this user");
        self.stream.write_all(b"BEGIN\r\n")?;
        Ok(())
    }

    pub fn send(&mut self, to: &Object, Method(interface, method): Method, args: &[Arg]) -> Result<Sent> {
        self.serial += 1;
        let mut body = Writer::default();
        args.iter().for_each(|arg| body.arg(arg));
        // Little-endian, a method call, no flags, version 1.
        let mut message = Writer(vec![b'l', 1, 0, 1]);
        message.u32(body.0.len() as u32);
        message.u32(self.serial);
        let fields = message.0.len();
        message.u32(0);
        let signature: String = args.iter().map(Arg::signature).collect();
        for (code, kind, value) in [(1, "o", to.path.as_str()), (2, "s", interface), (3, "s", method), (6, "s", &to.bus_name), (8, "g", &signature)] {
            if value.is_empty() {
                continue;
            }
            message.align(8);
            message.0.push(code);
            message.signature(kind);
            if kind == "g" { message.signature(value) } else { message.text(value) }
        }
        let len = (message.0.len() - fields - 4) as u32;
        message.0[fields..fields + 4].copy_from_slice(&len.to_le_bytes());
        message.align(8);
        message.0.extend(body.0);
        self.stream.write_all(&message.0).context("write to the message bus")?;
        Ok(Sent(self.serial))
    }

    /// The answer to a call. An error of the bus itself ends the connection's use; an error
    /// the program answered with is [`Refused`].
    pub fn answer(&mut self, Sent(serial): Sent) -> Result<Vec<Value>> {
        let until = self.until.min(Instant::now() + ANSWER);
        loop {
            if let Some(answer) = self.answers.remove(&serial) {
                return Ok(answer?);
            }
            let left = until.saturating_duration_since(Instant::now());
            ensure!(!left.is_zero(), "the program did not answer");
            self.stream.set_read_timeout(Some(left))?;
            if let Some((to, answer)) = self.read()? {
                self.answers.insert(to, answer);
            }
        }
    }

    pub fn call(&mut self, to: &Object, method: Method, args: &[Arg]) -> Result<Vec<Value>> {
        let sent = self.send(to, method, args)?;
        self.answer(sent)
    }

    /// The next message, when it answers a call.
    fn read(&mut self) -> Result<Option<(u32, Answer)>> {
        let mut message = vec![0u8; 16];
        self.stream.read_exact(&mut message).context("the program did not answer")?;
        ensure!(message[0] == b'l', "the message bus uses another byte order");
        let mut head = Reader { bytes: &message, at: 4 };
        let (body, _serial, fields) = (head.u32()? as usize, head.u32()?, head.u32()? as usize);
        ensure!(body < MESSAGE_MAX && fields < MESSAGE_MAX, "a D-Bus message is too large");
        let start = (16 + fields).next_multiple_of(8);
        message.resize(start + body, 0);
        self.stream.read_exact(&mut message[16..]).context("the program did not answer")?;
        parse(&message, start)
    }
}

/// A whole message whose body begins at `start`: the call it answers, and how.
fn parse(message: &[u8], start: usize) -> Result<Option<(u32, Answer)>> {
    const RETURN: u8 = 2;
    const ERROR: u8 = 3;
    let mut head = Reader { bytes: message, at: 12 };
    let fields = head.value("a(yv)", 8)?;
    let field = |code: i64| fields.list().iter().find(|f| f.list().first().and_then(Value::int) == Some(code)).and_then(|f| f.list().get(1));
    let Some(serial) = field(5).and_then(Value::int) else { return Ok(None) };
    let signature = field(8).and_then(Value::text).unwrap_or_default();
    let body = Reader { bytes: message, at: start }.values(signature, 16)?;
    let answer = match message[1] {
        RETURN => Ok(body),
        ERROR => Err(Refused(body.first().and_then(Value::text).or(field(4).and_then(Value::text)).unwrap_or("refused").to_string())),
        _ => return Ok(None),
    };
    Ok(Some((serial as u32, answer)))
}

/// The socket of a `unix:` address (`path=` or `abstract=`), its first when it names several.
fn socket_address(address: &str) -> Result<SocketAddr> {
    let first = address.split(';').next().unwrap_or_default();
    let keys = first.strip_prefix("unix:").context("the message bus has no local address")?;
    let key = |name: &str| keys.split(',').find_map(|pair| pair.strip_prefix(name)?.strip_prefix('='));
    match (key("path"), key("abstract")) {
        (Some(path), _) => Ok(SocketAddr::from_pathname(path)?),
        (None, Some(name)) => Ok(SocketAddr::from_abstract_name(name)?),
        _ => bail!("the message bus has no local address"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An answer to call 7 with `signature` and a body, as a bus writes it.
    fn answer(kind: u8, signature: &str, body: impl FnOnce(&mut Writer)) -> (Vec<u8>, usize) {
        let mut m = Writer(vec![b'l', kind, 0, 1]);
        m.u32(0);
        m.u32(99);
        m.u32(0);
        m.0.push(5);
        m.signature("u");
        m.u32(7);
        m.align(8);
        m.0.push(8);
        m.signature("g");
        m.signature(signature);
        let fields = (m.0.len() - 16) as u32;
        m.0[12..16].copy_from_slice(&fields.to_le_bytes());
        m.align(8);
        let start = m.0.len();
        body(&mut m);
        (m.0, start)
    }

    #[test]
    fn an_answers_values_are_read_by_its_signature() {
        let (message, start) = answer(2, "a(so)uvai", |m| {
            m.u32(0);
            let at = m.0.len();
            m.align(8);
            let first = m.0.len();
            for (name, path) in [(":1.5", "/a"), (":1.6", "/b/c")] {
                m.align(8);
                m.text(name);
                m.text(path);
            }
            let len = (m.0.len() - first) as u32;
            m.0[at - 4..at].copy_from_slice(&len.to_le_bytes());
            m.u32(12);
            m.arg(&Arg::FloatVariant(0.5));
            m.u32(8);
            m.u32(-3i32 as u32);
            m.u32(4);
        });
        let (serial, values) = parse(&message, start).unwrap().unwrap();
        let pair = |a: &str, b: &str| Value::List(vec![Value::Text(a.into()), Value::Text(b.into())]);
        assert_eq!(serial, 7);
        assert_eq!(values.unwrap(), [Value::List(vec![pair(":1.5", "/a"), pair(":1.6", "/b/c")]), Value::Int(12), Value::Float(0.5), Value::List(vec![Value::Int(-3), Value::Int(4)])]);
        // Cut short anywhere, it is refused, never read past its end.
        for len in start..message.len() {
            assert!(parse(&message[..len], start).is_err(), "{len} bytes");
        }
    }

    #[test]
    fn an_error_says_why() {
        let (message, start) = answer(3, "s", |m| m.text("no such object"));
        assert_eq!(parse(&message, start).unwrap().unwrap().1.unwrap_err().0, "no such object");
    }

    #[test]
    fn a_connection_waits_no_longer_than_it_has_in_all() {
        let (stream, _silent) = UnixStream::pair().unwrap();
        let started = Instant::now();
        let mut bus = Bus { stream, until: started + Duration::from_millis(100), serial: 0, answers: HashMap::new() };
        for _ in 0..3 {
            assert!(bus.call(&Object::new(":1.5", "/a"), Method("a.b", "C"), &[]).is_err_and(|e| !e.is::<Refused>()));
        }
        assert!(started.elapsed() < ANSWER);
    }

    #[test]
    fn signatures_split_into_types() {
        for (signature, want) in [("s", Some(1)), ("a(so)u", Some(5)), ("(i(ss)a{sv})x", Some(12)), ("aai", Some(3)), ("a", None), ("(i", None), (")", None), ("z", None)] {
            assert_eq!(first_type(signature).ok(), want, "{signature}");
        }
    }

    #[test]
    fn a_bus_address_names_a_path_or_an_abstract_socket() {
        assert_eq!(socket_address("unix:path=/run/a,guid=12").unwrap().as_pathname().unwrap().to_str(), Some("/run/a"));
        assert_eq!(socket_address("unix:guid=1,abstract=/tmp/b;tcp:host=x").unwrap().as_abstract_name(), Some(&b"/tmp/b"[..]));
        assert!(socket_address("tcp:host=localhost,port=1").is_err());
    }
}
