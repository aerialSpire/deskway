package com.deskway.host.bridge

import android.net.LocalServerSocket
import android.net.LocalSocket
import android.net.LocalSocketAddress
import android.os.Build
import android.os.Process
import com.deskway.host.capture.encoderLevel
import com.deskway.host.deviceForm
import java.io.BufferedOutputStream
import java.io.BufferedReader
import java.io.Closeable
import java.io.IOException
import java.io.InputStreamReader
import java.security.SecureRandom

/**
 * The app's end of the bridge: an abstract local socket under a name made for one run of the
 * host program, which only this app's own user may connect to.
 */
class BridgeListener : Closeable {
    /** The socket's name, given to the host program in its environment. */
    val name: String = "com.deskway.host.bridge." + ByteArray(16).also { SecureRandom().nextBytes(it) }
        .joinToString("") { "%02x".format(it) }
    private val server = LocalServerSocket(name)

    /** Waits for the host program; [close] or [unblock] ends the wait. */
    fun accept(): BridgeConnection {
        val socket = server.accept()
        if (socket.peerCredentials.uid != Process.myUid()) {
            socket.close()
            throw IOException("the bridge was reached by another app")
        }
        return BridgeConnection(socket)
    }

    /** Ends a pending [accept] (closing the socket does not): it returns a connection that ends at once. */
    fun unblock() {
        try {
            LocalSocket().use { it.connect(LocalSocketAddress(name)) }
        } catch (_: IOException) {
            // Nothing waits.
        }
    }

    override fun close() = server.close()
}

class BridgeConnection(private val socket: LocalSocket) : Closeable {
    /** The process at the other end: the host program's. */
    val pid: Int = socket.peerCredentials.pid
    private val out = BufferedOutputStream(socket.outputStream)
    private val input = BufferedReader(InputStreamReader(socket.inputStream, Charsets.UTF_8))

    /** Greets the host program and returns once it greeted back with the same version. */
    fun handshake() {
        send(AppMessage.Hello(VERSION, Build.MODEL, Build.VERSION.SDK_INT, deviceForm(), encoderLevel()))
        val hello = receive() ?: throw IOException("the host program closed the bridge")
        if (hello !is HostMessage.Hello || hello.version != VERSION) {
            throw IOException("the host program speaks another bridge version: $hello")
        }
    }

    fun send(message: AppMessage) {
        val line = (Codec.encode(message) + "\n").toByteArray(Charsets.UTF_8)
        synchronized(out) {
            out.write(line)
            out.flush()
        }
    }

    /** The next message; null at the end of the bridge. */
    fun receive(): HostMessage? = input.readLine()?.let(Codec::decode)

    override fun close() = socket.close()
}
