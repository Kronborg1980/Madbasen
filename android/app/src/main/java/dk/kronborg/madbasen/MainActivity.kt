package dk.kronborg.madbasen

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.speech.tts.TextToSpeech
import android.view.WindowManager
import android.webkit.*
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.aggregate.AggregateMetric
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.*
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import androidx.lifecycle.lifecycleScope
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.time.*
import java.util.Locale
import kotlin.math.roundToInt
import kotlin.reflect.KClass

/**
 * MadBasen for Android: the web app (always the newest version from GitHub Pages) in a WebView,
 * plus a small bridge (window.MadBasenNative) for Health Connect, camera, speech and Google sign-in.
 */
class MainActivity : ComponentActivity() {

    private val appUrl = "https://kronborg1980.github.io/Madbasen/"
    private val appHost = "kronborg1980.github.io"
    private lateinit var web: WebView
    private var tts: TextToSpeech? = null
    private var ttsReady = false

    private val readTypes: List<KClass<out Record>> = listOf(
        StepsRecord::class, DistanceRecord::class, ActiveCaloriesBurnedRecord::class, TotalCaloriesBurnedRecord::class,
        HeartRateRecord::class, RestingHeartRateRecord::class, SleepSessionRecord::class, ExerciseSessionRecord::class
    )
    private val perms: Set<String> = readTypes.map { HealthPermission.getReadPermission(it) }.toSet()
    private val hc by lazy { HealthConnectClient.getOrCreate(this) }

    // pending callbacks
    private var permCb: String? = null
    private var fileCb: ValueCallback<Array<Uri>>? = null
    private var photoUri: Uri? = null
    private var webPermReq: PermissionRequest? = null

    private val healthPermLauncher = registerForActivityResult(PermissionController.createRequestPermissionResultContract()) { granted ->
        permCb?.let { reply(it, JSONObject().put("granted", JSONArray(granted.filter { p -> p in perms })).put("all", granted.containsAll(perms))) }
        permCb = null
    }
    private val takePicture = registerForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        fileCb?.onReceiveValue(if (ok && photoUri != null) arrayOf(photoUri!!) else null); fileCb = null
    }
    private val pickFile = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        fileCb?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res.resultCode, res.data)); fileCb = null
    }
    private var afterCameraPerm: ((Boolean) -> Unit)? = null
    private val cameraPerm = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        afterCameraPerm?.invoke(ok); afterCameraPerm = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = WebView(this)
        web.setBackgroundColor(0xFF0B0D1A.toInt())
        setContentView(web)
        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            cacheMode = WebSettings.LOAD_DEFAULT
            userAgentString = "$userAgentString MadBasenApp/${BuildConfigLite.version(this@MainActivity)}"
        }
        web.addJavascriptInterface(Bridge(), "MadBasenNative")
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                val u = req.url
                if (u.host == appHost) return false
                openExternal(u); return true          // YouTube, Open Food Facts, etc. open outside the app
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, cb: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                fileCb?.onReceiveValue(null); fileCb = cb
                if (params.isCaptureEnabled) withCamera { ok -> if (ok) launchCamera(params) else launchPicker(params) }
                else launchPicker(params)
                return true
            }
            override fun onPermissionRequest(request: PermissionRequest) {
                // barcode scanner (getUserMedia) needs the camera
                if (request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) {
                    webPermReq = request
                    withCamera { ok -> runOnUiThread { if (ok) request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) else request.deny() } }
                } else request.deny()
            }
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                web.evaluateJavascript("(window.__mbBack && window.__mbBack()) ? 'y' : 'n'") { r ->
                    if (r?.contains("y") != true) { if (web.canGoBack()) web.goBack() else moveTaskToBack(true) }
                }
            }
        })
        tts = TextToSpeech(this) { st ->
            if (st == TextToSpeech.SUCCESS) { tts?.language = Locale("da", "DK"); ttsReady = true }
        }
        if (savedInstanceState != null) web.restoreState(savedInstanceState) else web.loadUrl(appUrl)
    }

    override fun onSaveInstanceState(outState: Bundle) { super.onSaveInstanceState(outState); web.saveState(outState) }
    override fun onResume() { super.onResume(); web.evaluateJavascript("window.__mbResume && window.__mbResume()", null) }
    override fun onDestroy() { tts?.shutdown(); super.onDestroy() }

    private fun withCamera(then: (Boolean) -> Unit) {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) then(true)
        else { afterCameraPerm = then; cameraPerm.launch(Manifest.permission.CAMERA) }
    }
    private fun launchCamera(params: WebChromeClient.FileChooserParams) {
        try {
            val dir = File(cacheDir, "photos").apply { mkdirs() }
            val f = File.createTempFile("mb_", ".jpg", dir)
            photoUri = FileProvider.getUriForFile(this, "$packageName.files", f)
            takePicture.launch(photoUri!!)
        } catch (e: Exception) { launchPicker(params) }
    }
    private fun launchPicker(params: WebChromeClient.FileChooserParams) {
        try { pickFile.launch(params.createIntent()) } catch (e: ActivityNotFoundException) { fileCb?.onReceiveValue(null); fileCb = null }
    }
    private fun openExternal(u: Uri) {
        try { startActivity(Intent(Intent.ACTION_VIEW, u)) } catch (_: Exception) { }
    }

    /** send a result back to JavaScript: window.__mbCb(id, data) */
    private fun reply(cb: String, data: Any) {
        val js = "window.__mbCb && window.__mbCb(${JSONObject.quote(cb)}, $data)"
        runOnUiThread { web.evaluateJavascript(js, null) }
    }
    private fun replyError(cb: String, e: Throwable) = reply(cb, JSONObject().put("error", e.message ?: e.javaClass.simpleName))

    // ---------------- Health Connect reading ----------------
    private suspend fun granted(): Set<String> = hc.permissionController.getGrantedPermissions()

    private suspend fun readDay(date: LocalDate, g: Set<String>, full: Boolean): JSONObject {
        val zone = ZoneId.systemDefault()
        val start = date.atStartOfDay(zone).toInstant()
        val endFull = date.plusDays(1).atStartOfDay(zone).toInstant()
        val end = if (endFull.isAfter(Instant.now())) Instant.now() else endFull
        val o = JSONObject().put("date", date.toString())
        fun has(k: KClass<out Record>) = HealthPermission.getReadPermission(k) in g

        val metrics = mutableSetOf<AggregateMetric<*>>()
        if (has(StepsRecord::class)) metrics += StepsRecord.COUNT_TOTAL
        if (full && has(DistanceRecord::class)) metrics += DistanceRecord.DISTANCE_TOTAL
        if (full && has(ActiveCaloriesBurnedRecord::class)) metrics += ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL
        if (full && has(TotalCaloriesBurnedRecord::class)) metrics += TotalCaloriesBurnedRecord.ENERGY_TOTAL
        if (full && has(HeartRateRecord::class)) { metrics += HeartRateRecord.BPM_AVG; metrics += HeartRateRecord.BPM_MIN; metrics += HeartRateRecord.BPM_MAX }
        if (has(RestingHeartRateRecord::class)) metrics += RestingHeartRateRecord.BPM_AVG
        if (metrics.isNotEmpty() && end.isAfter(start)) {
            val a = hc.aggregate(AggregateRequest(metrics, TimeRangeFilter.between(start, end)))
            a[StepsRecord.COUNT_TOTAL]?.let { o.put("steps", it) }
            a[DistanceRecord.DISTANCE_TOTAL]?.let { o.put("km", (it.inKilometers * 100).roundToInt() / 100.0) }
            a[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]?.let { o.put("activeKcal", it.inKilocalories.roundToInt()) }
            a[TotalCaloriesBurnedRecord.ENERGY_TOTAL]?.let { o.put("totalKcal", it.inKilocalories.roundToInt()) }
            a[HeartRateRecord.BPM_AVG]?.let { o.put("hrAvg", it) }
            a[HeartRateRecord.BPM_MIN]?.let { o.put("hrMin", it) }
            a[HeartRateRecord.BPM_MAX]?.let { o.put("hrMax", it) }
            a[RestingHeartRateRecord.BPM_AVG]?.let { o.put("hrRest", it) }
        }
        // sleep that ended on this date (night before)
        if (has(SleepSessionRecord::class)) {
            val sFrom = date.minusDays(1).atTime(16, 0).atZone(zone).toInstant()
            val sTo = date.atTime(16, 0).atZone(zone).toInstant()
            val ss = hc.readRecords(ReadRecordsRequest(SleepSessionRecord::class, TimeRangeFilter.between(sFrom, sTo))).records
                .filter { !it.endTime.isBefore(sFrom) && !it.endTime.isAfter(sTo) }
            if (ss.isNotEmpty()) {
                var total = 0L; var deep = 0L; var rem = 0L; var light = 0L; var awake = 0L
                ss.forEach { s ->
                    total += Duration.between(s.startTime, s.endTime).toMinutes()
                    s.stages.forEach { st ->
                        val m = Duration.between(st.startTime, st.endTime).toMinutes()
                        when (st.stage) {
                            SleepSessionRecord.STAGE_TYPE_DEEP -> deep += m
                            SleepSessionRecord.STAGE_TYPE_REM -> rem += m
                            SleepSessionRecord.STAGE_TYPE_LIGHT -> light += m
                            SleepSessionRecord.STAGE_TYPE_AWAKE, SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED -> awake += m
                        }
                    }
                }
                val main = ss.maxByOrNull { Duration.between(it.startTime, it.endTime) }!!
                o.put("sleepMin", total - awake)
                if (full) {
                    o.put("sleepStart", main.startTime.atZone(zone).toLocalTime().toString().take(5))
                    o.put("sleepEnd", main.endTime.atZone(zone).toLocalTime().toString().take(5))
                    if (deep + rem + light > 0) o.put("deep", deep).put("rem", rem).put("light", light).put("awake", awake)
                }
            }
        }
        if (full && has(ExerciseSessionRecord::class) && end.isAfter(start)) {
            val ex = hc.readRecords(ReadRecordsRequest(ExerciseSessionRecord::class, TimeRangeFilter.between(start, end))).records
            val arr = JSONArray()
            ex.forEach { e ->
                arr.put(JSONObject().put("title", e.title ?: "").put("type", e.exerciseType)
                    .put("min", Duration.between(e.startTime, e.endTime).toMinutes())
                    .put("start", e.startTime.atZone(zone).toLocalTime().toString().take(5)))
            }
            o.put("exercise", arr)
        }
        return o
    }

    // ---------------- the JavaScript bridge ----------------
    inner class Bridge {
        @JavascriptInterface fun isApp(): Boolean = true
        @JavascriptInterface fun version(): String = BuildConfigLite.version(this@MainActivity)

        /** 3 = available, 2 = Health Connect needs install/update, 1 = not supported */
        @JavascriptInterface fun healthStatus(): Int = HealthConnectClient.getSdkStatus(this@MainActivity)

        @JavascriptInterface fun healthGranted(cb: String) {
            lifecycleScope.launch {
                try { val g = granted(); reply(cb, JSONObject().put("granted", JSONArray(g.filter { it in perms })).put("all", g.containsAll(perms)).put("any", g.any { it in perms })) }
                catch (e: Throwable) { replyError(cb, e) }
            }
        }
        @JavascriptInterface fun healthRequest(cb: String) {
            runOnUiThread {
                if (HealthConnectClient.getSdkStatus(this@MainActivity) != HealthConnectClient.SDK_AVAILABLE) {
                    openHealthConnectStore(); reply(cb, JSONObject().put("error", "unavailable")); return@runOnUiThread
                }
                permCb = cb
                try { healthPermLauncher.launch(perms) } catch (e: Throwable) { permCb = null; replyError(cb, e) }
            }
        }
        /** one day in detail. date = yyyy-mm-dd */
        @JavascriptInterface fun healthDay(cb: String, date: String) {
            lifecycleScope.launch {
                try { val g = granted(); val o = withContext(Dispatchers.IO) { readDay(LocalDate.parse(date), g, true) }; reply(cb, o) }
                catch (e: Throwable) { replyError(cb, e) }
            }
        }
        /** last n days: steps, sleep, resting heart rate */
        @JavascriptInterface fun healthDays(cb: String, n: Int) {
            lifecycleScope.launch {
                try {
                    val g = granted(); val today = LocalDate.now()
                    val arr = withContext(Dispatchers.IO) { JSONArray().also { a -> for (i in (n.coerceIn(1, 90) - 1) downTo 0) a.put(readDay(today.minusDays(i.toLong()), g, false)) } }
                    reply(cb, JSONObject().put("days", arr))
                } catch (e: Throwable) { replyError(cb, e) }
            }
        }
        @JavascriptInterface fun openHealthConnect() {
            runOnUiThread {
                try {
                    val i = if (Build.VERSION.SDK_INT >= 34) Intent("android.health.connect.action.MANAGE_HEALTH_PERMISSIONS").putExtra(Intent.EXTRA_PACKAGE_NAME, packageName)
                            else Intent("androidx.health.ACTION_HEALTH_CONNECT_SETTINGS")
                    startActivity(i)
                } catch (_: Exception) { openHealthConnectStore() }
            }
        }
        @JavascriptInterface fun openSamsungHealth() {
            runOnUiThread {
                val i = packageManager.getLaunchIntentForPackage("com.sec.android.app.shealth")
                if (i != null) startActivity(i) else openExternal(Uri.parse("market://details?id=com.sec.android.app.shealth"))
            }
        }
        @JavascriptInterface fun speak(text: String) {
            if (ttsReady) tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "mb")
        }
        @JavascriptInterface fun keepAwake(on: Boolean) {
            runOnUiThread { if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
        }
        /** Google login inside the app (Google blocks its login page in web views) */
        @JavascriptInterface fun googleSignIn(cb: String, webClientId: String) {
            lifecycleScope.launch {
                try {
                    val opt = GetSignInWithGoogleOption.Builder(webClientId).build()
                    val res = CredentialManager.create(this@MainActivity).getCredential(this@MainActivity, GetCredentialRequest.Builder().addCredentialOption(opt).build())
                    val c = res.credential
                    if (c is CustomCredential && c.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
                        reply(cb, JSONObject().put("idToken", GoogleIdTokenCredential.createFrom(c.data).idToken))
                    } else reply(cb, JSONObject().put("error", "unexpected credential"))
                } catch (e: Throwable) { replyError(cb, e) }
            }
        }
        /** Android share sheet (Messenger, SMS, mail …) */
        @JavascriptInterface fun share(text: String) {
            runOnUiThread {
                val i = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT, "MadBasen").putExtra(Intent.EXTRA_TEXT, text)
                startActivity(Intent.createChooser(i, "Del MadBasen"))
            }
        }
        /** save a text file (data export) to Downloads */
        @JavascriptInterface fun saveFile(name: String, content: String) {
            runOnUiThread {
                try {
                    val v = ContentValues().apply {
                        put(MediaStore.Downloads.DISPLAY_NAME, name); put(MediaStore.Downloads.MIME_TYPE, "application/json")
                    }
                    val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v)!!
                    contentResolver.openOutputStream(uri)!!.use { it.write(content.toByteArray()) }
                    Toast.makeText(this@MainActivity, "Gemt i Overførsler: $name", Toast.LENGTH_LONG).show()
                } catch (e: Exception) { Toast.makeText(this@MainActivity, "Kunne ikke gemme filen", Toast.LENGTH_LONG).show() }
            }
        }
    }

    private fun openHealthConnectStore() {
        openExternal(Uri.parse("market://details?id=com.google.android.apps.healthdata&url=healthconnect%3A%2F%2Fonboarding"))
    }
}

/** small helper so we don't depend on generated BuildConfig */
object BuildConfigLite {
    fun version(a: ComponentActivity): String = try {
        val p = a.packageManager.getPackageInfo(a.packageName, 0); p.versionName ?: "1"
    } catch (_: Exception) { "1" }
}
