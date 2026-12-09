package com.homeledger.android.capture

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationManagerCompat
import com.homeledger.android.HomeLedgerApp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class CaptureActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val captureId = intent.getLongExtra(CapturePipeline.EXTRA_CAPTURE_ID, -1L)
        val notifId = intent.getIntExtra(CapturePipeline.EXTRA_NOTIF_ID, -1)
        if (captureId <= 0L) return
        if (notifId > 0) {
            NotificationManagerCompat.from(context).cancel(notifId)
        }
        val app = context.applicationContext as? HomeLedgerApp ?: return
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                when (intent.action) {
                    CapturePipeline.ACTION_UNDO_TXN -> app.container.capturePipeline.undoAutoPostedCapture(captureId)
                    CapturePipeline.ACTION_APPROVE_PENDING -> app.container.capturePipeline.approvePendingCapture(captureId)
                    CapturePipeline.ACTION_DISMISS_PENDING -> app.container.capturePipeline.dismissPendingCapture(captureId)
                }
            } finally {
                pending.finish()
            }
        }
    }
}
