package br.app.konglift

import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

private const val BACK_SCRIPT =
    "typeof window.handleAndroidBack === 'function' && window.handleAndroidBack() === true"

class MainActivity : ComponentActivity() {
    private lateinit var webView: WebView
    private var pendingFileCallback: ValueCallback<Array<Uri>>? = null
    private val ioExecutor: ExecutorService = Executors.newSingleThreadExecutor()
    private lateinit var resultDelivery: ResultDelivery
    private lateinit var exportCoordinator: BackupExportCoordinator<Uri>
    private lateinit var pickedFiles: PickedFileCopier

    private val openDocument =
        registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            if (uri == null) deliverChosenFile(null) else copyChosenFile(uri)
        }

    private val createDocument =
        registerForActivityResult(ActivityResultContracts.CreateDocument(BACKUP_MIME_TYPE)) { uri ->
            exportCoordinator.onDocumentChosen(uri)
        }

    private val backCallback =
        object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(BACK_SCRIPT) { handled ->
                    if (handled != "true") leaveApp()
                }
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
            WebView.setWebContentsDebuggingEnabled(true)
        }
        pickedFiles = PickedFileCopier(File(cacheDir, PICKED_DIR))
        ioExecutor.execute { pickedFiles.clear() }
        resultDelivery = ResultDelivery { script -> webView.post { webView.evaluateJavascript(script, null) } }
        exportCoordinator =
            BackupExportCoordinator(
                mainExecutor = ContextCompat.getMainExecutor(this),
                ioExecutor = ioExecutor,
                documents = ContentResolverDocuments(contentResolver),
                delivery = resultDelivery,
                launchPicker = { name -> createDocument.launch(name) },
            )
        webView = createWebView()
        setContentView(createContainer(webView))
        onBackPressedDispatcher.addCallback(this, backCallback)
        webView.loadUrl(AppOrigin.START_URL)
    }

    override fun onDestroy() {
        deliverChosenFile(null)
        resultDelivery.close()
        ioExecutor.shutdown()
        webView.destroy()
        super.onDestroy()
    }

    private fun createWebView(): WebView =
        WebView(this).apply {
            setBackgroundColor(getColor(R.color.background))
            with(settings) {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                javaScriptCanOpenWindowsAutomatically = false
                setSupportMultipleWindows(false)
                setGeolocationEnabled(false)
            }
            val assetLoader =
                WebViewAssetLoader.Builder()
                    .addPathHandler(AppOrigin.ASSETS_PATH, WebViewAssetLoader.AssetsPathHandler(this@MainActivity))
                    .build()
            webViewClient = AppWebViewClient(assetLoader, onRendererGone = ::recreate)
            webChromeClient = FileChooserClient()
            addJavascriptInterface(AndroidStorageBridge(FileStateStore(filesDir)), AndroidStorageBridge.JS_NAME)
            addJavascriptInterface(AndroidBackupBridge(exportCoordinator), AndroidBackupBridge.JS_NAME)
            addJavascriptInterface(AndroidUpdatesBridge(installedVersionName(), ::openInBrowser), AndroidUpdatesBridge.JS_NAME)
            addJavascriptInterface(AndroidFilesBridge(::releasePickedFiles), AndroidFilesBridge.JS_NAME)
        }

    private fun installedVersionName(): String =
        try {
            val info =
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    packageManager.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0))
                } else {
                    @Suppress("DEPRECATION")
                    packageManager.getPackageInfo(packageName, 0)
                }
            info.versionName.orEmpty()
        } catch (error: PackageManager.NameNotFoundException) {
            ""
        }

    private fun openInBrowser(url: String): Boolean =
        try {
            startActivity(Intent(Intent.ACTION_VIEW, url.toUri()).addCategory(Intent.CATEGORY_BROWSABLE))
            true
        } catch (error: ActivityNotFoundException) {
            false
        }

    private fun createContainer(content: WebView): FrameLayout =
        FrameLayout(this).apply {
            setBackgroundColor(getColor(R.color.background))
            addView(content, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            ViewCompat.setOnApplyWindowInsetsListener(this) { view, insets ->
                val bars =
                    insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
                val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
                val padding = contentPadding(bars.left, bars.top, bars.right, bars.bottom, ime.bottom)
                view.setPadding(padding.left, padding.top, padding.right, padding.bottom)
                WindowInsetsCompat.CONSUMED
            }
        }

    private fun leaveApp() {
        backCallback.isEnabled = false
        onBackPressedDispatcher.onBackPressed()
        backCallback.isEnabled = true
    }

    private fun releasePickedFiles() {
        runCatching { ioExecutor.execute { pickedFiles.clear() } }
    }

    private fun copyChosenFile(source: Uri) {
        val callback = pendingFileCallback ?: return
        ioExecutor.execute {
            val copy =
                runCatching {
                    val file = pickedFiles.copy(ContentResolverPickedSource(contentResolver, source))
                    FileProvider.getUriForFile(this, "$packageName.$PICKED_DIR", file)
                }.getOrNull()
            runOnUiThread {
                if (pendingFileCallback !== callback) return@runOnUiThread
                deliverChosenFile(copy)
                if (copy == null) Toast.makeText(this, R.string.picked_file_unreadable, Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun deliverChosenFile(uri: Uri?) {
        pendingFileCallback?.onReceiveValue(uri?.let { arrayOf(it) })
        pendingFileCallback = null
    }

    private inner class FileChooserClient : WebChromeClient() {
        override fun onShowFileChooser(
            view: WebView,
            filePathCallback: ValueCallback<Array<Uri>>,
            fileChooserParams: FileChooserParams,
        ): Boolean {
            deliverChosenFile(null)
            pendingFileCallback = filePathCallback
            try {
                openDocument.launch(FilePickerTypes.mimeTypesFor(fileChooserParams.acceptTypes))
            } catch (error: ActivityNotFoundException) {
                deliverChosenFile(null)
            }
            return true
        }
    }
}
