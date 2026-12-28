package com.deskway.host

import android.content.Context
import android.os.Environment
import android.util.Log
import java.io.File
import java.io.IOException
import java.util.Locale
import org.json.JSONObject

/**
 * The Deskway host program, built from host/ in this repository and installed as
 * lib/<abi>/libdeskway_host.so so that it lands in the native library folder, the one place
 * an app may run a program from. It keeps its sign-in and its home in the app's private files.
 */
object HostProgram {
    private const val TAG = "deskway-host"

    /** The host's sign-in and state, beside (not inside) its home. */
    fun dataDir(context: Context) = File(context.filesDir, "host")

    /** The home of the host's terminal, and of its file tools until the person allows the phone's files. */
    fun home(context: Context) = File(context.filesDir, "home").apply { mkdirs() }

    /** The host's own config file, which signing in writes. */
    private fun config(context: Context) = File(dataDir(context), "host.json")

    /** Whether this phone has signed in. */
    fun enrolled(context: Context) = config(context).isFile

    /** The remote access switch as the host saved it; null while signed out. */
    fun remoteAccess(context: Context): Boolean? = try {
        JSONObject(config(context).readText()).optBoolean("remote_access")
    } catch (_: Exception) {
        null
    }

    /** The command saves the switch before notifying a running host. Check both outcomes. */
    fun setRemoteAccess(context: Context, allow: Boolean): Boolean = try {
        val result = run(context, listOf("remote-access", if (allow) "on" else "off"))
        result.code == 0 && remoteAccess(context) == allow
    } catch (error: IOException) {
        Log.w(TAG, "Could not change remote access", error)
        false
    }

    /** Forgets the sign-in: the host starts signed out. The account removes the phone in My devices. */
    fun forget(context: Context) {
        dataDir(context).deleteRecursively()
    }

    /** Starts the program with [args]; [bridge] names the bridge socket when it talks to the app. */
    fun start(context: Context, args: List<String>, bridge: String? = null): Process {
        val program = File(context.applicationInfo.nativeLibraryDir, "libdeskway_host.so")
        val builder = ProcessBuilder(listOf(program.path) + args)
        builder.environment().apply {
            put("DESKWAY_HOME", dataDir(context).path)
            put("HOME", home(context).path)
            put("EXTERNAL_STORAGE", Environment.getExternalStorageDirectory().path)
            put("TMPDIR", context.cacheDir.path)
            put("LANG", Locale.getDefault().toLanguageTag().replace('-', '_') + ".UTF-8")
            // OpenSSL's own lookup does not know Android's certificate store.
            put("SSL_CERT_DIR", "/system/etc/security/cacerts")
            if (bridge != null) put("DESKWAY_BRIDGE", bridge) else remove("DESKWAY_BRIDGE")
        }
        builder.directory(home(context))
        return builder.start()
    }

    /** Copies the program's output to the log until it ends. */
    fun log(process: Process) {
        pump(process.inputStream.bufferedReader(), Log.INFO)
        pump(process.errorStream.bufferedReader(), Log.WARN)
    }

    private fun pump(reader: java.io.BufferedReader, priority: Int) {
        Thread {
            try {
                reader.useLines { lines -> lines.forEach { Log.println(priority, TAG, it) } }
            } catch (_: IOException) {
                // Ended with destroy(), which closes its output.
            }
        }.apply {
            isDaemon = true
            start()
        }
    }

    data class Result(val code: Int, val errors: String)

    /** Runs one command to its end: [input] goes to its standard input. */
    fun run(context: Context, args: List<String>, input: String? = null): Result {
        val process = start(context, args)
        process.outputStream.use { stream -> input?.let { stream.write((it + "\n").toByteArray()) } }
        val errors = StringBuilder()
        val reader = Thread { errors.append(process.errorStream.bufferedReader().readText()) }.apply { start() }
        process.inputStream.bufferedReader().forEachLine { Log.i(TAG, it) }
        reader.join()
        val code = process.waitFor()
        Log.i(TAG, "${args.firstOrNull()}: exit $code")
        return Result(code, errors.toString())
    }

    /** The licences of everything the program is built from, as it carries them. */
    fun licences(context: Context): String {
        val process = start(context, listOf("licenses"))
        process.outputStream.close()
        return process.inputStream.bufferedReader().use { it.readText() }
    }

    /** The reason a failed command gave: its last error line, without the "Error: " it starts with. */
    fun reason(result: Result) = result.errors.lineSequence().lastOrNull { it.isNotBlank() }
        ?.removePrefix("Error: ")?.trim().orEmpty()
}
