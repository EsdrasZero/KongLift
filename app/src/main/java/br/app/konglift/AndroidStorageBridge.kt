package br.app.konglift

import android.webkit.JavascriptInterface

class AndroidStorageBridge(private val store: FileStateStore) {
    @JavascriptInterface
    fun load(): String = StorageEnvelope.encode(store.load())

    @JavascriptInterface
    fun save(content: String?): Boolean = content != null && store.save(content)

    @JavascriptInterface
    fun loadHistory(name: String?): String =
        StorageEnvelope.encode(name?.let(store::loadHistory) ?: LoadResult.Failed("InvalidName"))

    @JavascriptInterface
    fun saveHistory(name: String?, content: String?): Boolean =
        name != null && content != null && store.saveHistory(name, content)

    @JavascriptInterface
    fun collectHistoryGarbage(): Boolean = store.collectHistoryGarbage()

    @JavascriptInterface
    fun savePreV3Copy(): String? = store.savePreV3Copy()

    @JavascriptInterface
    fun archiveCorrupted(timestamp: String?): String? = timestamp?.let(store::archiveCorrupted)

    @JavascriptInterface
    fun saveSafetyCopy(timestamp: String?): String? = timestamp?.let(store::saveSafetyCopy)

    @JavascriptInterface
    fun discardSafetyCopy(name: String?): Boolean = name != null && store.discardSafetyCopy(name)

    @JavascriptInterface
    fun pruneSafetyCopies(): Boolean = store.pruneSafetyCopies()

    @JavascriptInterface
    fun loadLatestSafetyCopy(): String = StorageEnvelope.encode(store.loadLatestSafetyCopy())

    companion object {
        const val JS_NAME = "AndroidStorage"
    }
}
