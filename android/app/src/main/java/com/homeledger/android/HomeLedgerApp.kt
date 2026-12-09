package com.homeledger.android

import android.app.Application
import coil.ImageLoader
import coil.ImageLoaderFactory
import coil.decode.SvgDecoder
import com.homeledger.android.capture.CapturePipeline
import com.homeledger.android.core.db.HomeLedgerDatabase
import com.homeledger.android.core.network.DualUrlClient
import com.homeledger.android.core.prefs.AppPrefs

class AppContainer(app: Application) {
    val prefs: AppPrefs = AppPrefs(app)
    val db: HomeLedgerDatabase = HomeLedgerDatabase.build(app)
    val client: DualUrlClient = DualUrlClient(prefs)
    val capturePipeline: CapturePipeline = CapturePipeline(app, prefs, db, client)
}

class HomeLedgerApp : Application(), ImageLoaderFactory {

    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
        container.capturePipeline.ensureNotificationChannel()
    }

    override fun newImageLoader(): ImageLoader =
        ImageLoader.Builder(this)
            .okHttpClient(container.client.okHttpClient)
            .components {
                add(SvgDecoder.Factory())
            }
            .crossfade(true)
            .build()
}
