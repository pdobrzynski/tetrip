package com.moblight.daemon.diag

import com.moblight.daemon.proto.DiagnosticEvent
import com.moblight.daemon.proto.DiagnosticsRequest
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow

/**
 * Implements the StreamDiagnostics RPC body. Called from DeviceServiceImpl so
 * we don't fragment the gRPC surface across multiple service registrations
 * (StreamDiagnostics is part of DeviceService).
 *
 * On subscribe: optionally drain the ring buffer first (clock-synced via
 * wall_ms on the very first event of the stream), then forward the live
 * SharedFlow until the client disconnects.
 */
object DiagnosticsStream {

    fun stream(request: DiagnosticsRequest): Flow<DiagnosticEvent> = flow {
        var clockSynced = false

        if (request.replayBuffer) {
            val replay = Diagnostics.snapshot()
            for (event in replay) {
                emit(if (!clockSynced) stampWallMs(event).also { clockSynced = true } else event)
            }
        }

        Diagnostics.events.collect { event ->
            emit(if (!clockSynced) stampWallMs(event).also { clockSynced = true } else event)
        }
    }

    private fun stampWallMs(event: DiagnosticEvent): DiagnosticEvent =
        if (event.wallMs != 0L) event
        else event.toBuilder().setWallMs(System.currentTimeMillis()).build()
}
