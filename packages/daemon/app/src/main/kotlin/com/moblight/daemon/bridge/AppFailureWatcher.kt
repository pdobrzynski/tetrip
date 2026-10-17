package com.moblight.daemon.bridge

import android.app.UiAutomation
import android.os.ParcelFileDescriptor
import android.util.Log
import com.moblight.daemon.proto.AppFailure
import java.io.BufferedReader
import java.io.Closeable
import java.io.InputStreamReader
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Follows the system crash and event logs and reports app crashes and ANRs as
 * they happen. The logs are read through UiAutomation's shell identity, so no
 * extra permission is needed. Without this, a crash on a device that does not
 * show crash dialogs just returns to the launcher with nothing to observe.
 *
 *  - `am_crash` / `am_anr` (events buffer) give package, pid and reason.
 *  - `AndroidRuntime` lines (crash buffer) carry the Java stack trace, which
 *    precedes the matching `am_crash`.
 */
class AppFailureWatcher(private val uiAuto: UiAutomation) {

    /** Starts following the logs from now on. [onFailure] runs on a background thread. */
    fun start(onFailure: (AppFailure) -> Unit): Closeable {
        val now = System.currentTimeMillis()
        val since = "${now / 1000}.${"%03d".format(now % 1000)}"
        val pfd = uiAuto.executeShellCommand("logcat -b crash,events -v threadtime -T $since")
        val input = ParcelFileDescriptor.AutoCloseInputStream(pfd)
        val closed = AtomicBoolean(false)

        val thread = Thread {
            val stacks = HashMap<Int, StringBuilder>()
            try {
                BufferedReader(InputStreamReader(input)).useLines { lines ->
                    for (line in lines) {
                        val entry = LINE.matchEntire(line) ?: continue
                        val (pidText, tag, message) = entry.destructured
                        when (tag.trim()) {
                            "AndroidRuntime" -> collectStack(stacks, pidText.toInt(), message)
                            "am_crash"       -> parseCrash(message, stacks)?.let(onFailure)
                            "am_anr"         -> parseAnr(message)?.let(onFailure)
                        }
                    }
                }
            } catch (e: Exception) {
                if (!closed.get()) Log.w("moblight", "app failure watcher stopped", e)
            }
        }.apply { isDaemon = true; name = "moblight-app-failures" }
        thread.start()

        return Closeable {
            closed.set(true)
            input.close()
            thread.interrupt()
        }
    }

    private fun collectStack(stacks: HashMap<Int, StringBuilder>, pid: Int, message: String) {
        if (message.startsWith("FATAL EXCEPTION")) {
            stacks[pid] = StringBuilder()
            return
        }
        val stack = stacks[pid] ?: return
        if (message.startsWith("Process: ")) return
        if (stack.length < MAX_STACK_CHARS) stack.append(message).append('\n')
    }

    // am_crash: [user, pid, process, flags, exception, message, file, line, recoverable]
    private fun parseCrash(message: String, stacks: HashMap<Int, StringBuilder>): AppFailure? {
        val fields = message.removeSurrounding("[", "]").split(",", limit = 6)
        if (fields.size < 6) return null
        val pid = fields[1].trim().toIntOrNull() ?: return null
        val exception = fields[4].trim()
        // message, file, line, recoverable - the message itself may contain commas
        val detail = fields[5].split(",").dropLast(3).joinToString(",").trim()
        return AppFailure.newBuilder()
            .setKind(AppFailure.Kind.CRASH)
            .setPackageName(fields[2].trim().substringBefore(':'))
            .setPid(pid)
            .setReason(if (detail.isEmpty()) exception else "$exception: $detail")
            .setStacktrace(stacks.remove(pid)?.toString()?.trimEnd() ?: "")
            .build()
    }

    // am_anr: [user, pid, package, flags, reason]
    private fun parseAnr(message: String): AppFailure? {
        val fields = message.removeSurrounding("[", "]").split(",", limit = 5)
        if (fields.size < 5) return null
        return AppFailure.newBuilder()
            .setKind(AppFailure.Kind.ANR)
            .setPackageName(fields[2].trim().substringBefore(':'))
            .setPid(fields[1].trim().toIntOrNull() ?: 0)
            .setReason(fields[4].trim())
            .build()
    }

    private companion object {
        // threadtime: "MM-DD HH:MM:SS.mmm  PID  TID L TAG     : message"
        val LINE = Regex("""^\S+ \S+\s+(\d+)\s+\d+ \w ([^:]+): (.*)$""")
        const val MAX_STACK_CHARS = 8_000
    }
}
