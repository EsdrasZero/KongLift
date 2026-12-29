package br.app.konglift

import android.net.Uri
import android.webkit.JavascriptInterface

class AndroidBackupBridge(private val coordinator: BackupExportCoordinator<Uri>) {
    @JavascriptInterface
    fun exportBackup(requestId: String?, name: String?, content: String?): Boolean =
        coordinator.begin(requestId, name, content)

    @JavascriptInterface
    fun ready() = coordinator.markReady()

    companion object {
        const val JS_NAME = "AndroidBackup"
    }
}
