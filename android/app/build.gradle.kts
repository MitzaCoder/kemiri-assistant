import org.gradle.api.DefaultTask
import org.gradle.api.file.DirectoryProperty
import org.gradle.api.file.RegularFileProperty
import org.gradle.api.tasks.InputFile
import org.gradle.api.tasks.Optional
import org.gradle.api.tasks.OutputDirectory
import org.gradle.api.tasks.PathSensitive
import org.gradle.api.tasks.PathSensitivity
import org.gradle.api.tasks.TaskAction
import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.compose.compiler)
    alias(libs.plugins.kotlin.serialization)
}

// Keep Firebase (including its auto-initializing provider) out of published builds.
val withFirebase = file("google-services.json").exists()
if (withFirebase) apply(plugin = "com.google.gms.google-services")

/**
 * A build's own server, from -Pkemiri-assistant.server, gradle.properties, or the
 * gitignored local.properties (which also holds sdk.dir for a plain SDK).
 * With none, pairing a phone sets the address.
 */
val localProperties = providers.fileContents(rootProject.layout.projectDirectory.file("local.properties"))
    .asText
    .orElse("")
    .map { text -> Properties().apply { load(text.reader()) } }
val defaultServer = providers.gradleProperty("kemiri-assistant.server")
    .orElse(localProperties.map { it.getProperty("kemiri-assistant.server").orEmpty() })
    .get()
    .trim()

fun javaString(value: String) = "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

/**
 * The custom URL scheme the app answers to, in one place: the manifest's
 * intent filter takes it from here (`${pairScheme}`) and so does the app's
 * own parsing, through `BuildConfig.PAIR_SCHEME`. The pairing link itself is
 * `<scheme>://pair?server=…&id=…#token=…` (`data/Pairing.kt`, `AUTH.md`), so
 * renaming the project changes this line.
 */
val pairScheme = "kemiri-assistant"

// Release signing: the keystore and its passwords live in keystore.properties,
// outside the repository (see the README). Without it a release is unsigned.
val keystoreProperties = providers.fileContents(rootProject.layout.projectDirectory.file("keystore.properties"))
    .asText
    .orElse("")
    .map { text -> Properties().apply { load(text.reader()) } }
    .get()

android {
    sourceSets["main"].kotlin.srcDir(if (withFirebase) "src/firebase/kotlin" else "src/noFirebase/kotlin")
    namespace = "dev.kemiri.assistant"
    compileSdk = 37
    // The SDK comes read-only from flake.nix, so AGP can't fetch its default
    // build-tools; keep this and compileSdk in step with the flake.
    buildToolsVersion = "37.0.0"

    defaultConfig {
        applicationId = "dev.kemiri.assistant"
        // Android 12: dynamic color and the splash screen API without compat code.
        minSdk = 31
        targetSdk = 37
        versionCode = 1
        versionName = "0.1.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        // Empty when the build names no server: pairing a phone sets its address.
        buildConfigField("String", "DEFAULT_SERVER", javaString(defaultServer))
        buildConfigField("String", "PAIR_SCHEME", javaString(pairScheme))
        // The manifest's pairing-link intent filter, from the same line.
        manifestPlaceholders["pairScheme"] = pairScheme
    }

    signingConfigs {
        if (keystoreProperties.isNotEmpty()) {
            fun required(name: String): String =
                keystoreProperties.getProperty(name)?.takeIf { it.isNotBlank() }
                    ?: throw GradleException("keystore.properties must set $name (see the README)")
            create("release") {
                storeFile = rootProject.file(required("storeFile"))
                storePassword = required("storePassword")
                keyAlias = required("keyAlias")
                keyPassword = required("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // No keystore.properties: leave the APK unsigned, as before.
            signingConfigs.findByName("release")?.let { signingConfig = it }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // tm4e logs through android.util.Log, which JVM tests stub out.
    testOptions.unitTests.isReturnDefaultValues = true

    // LicencesTest reads the generated notices; rerun it when they change.
    testOptions.unitTests.all {
        it.inputs.file(file("src/main/assets/third-party-notices.json"))
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }
}

dependencies {
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.appcompat)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.datastore.preferences)
    implementation(libs.androidx.navigation3.runtime)
    implementation(libs.androidx.navigation3.ui)
    implementation(libs.androidx.lifecycle.viewmodel.navigation3)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.okhttp)
    implementation(libs.okhttp.sse)
    implementation(libs.haze)
    implementation(libs.commonmark)
    // QR codes of train tickets (ui/components/QrCode.kt).
    implementation(libs.zxing.core)
    implementation(libs.commonmark.autolink)
    implementation(libs.commonmark.footnotes)
    implementation(libs.commonmark.strikethrough)
    implementation(libs.commonmark.tables)
    implementation(libs.commonmark.tasklist)
    implementation(libs.jlatexmath)
    implementation(libs.textmate)
    implementation(libs.textmate.editor)
    implementation("org.unifiedpush.android:connector:3.3.6")
    // The tracked notices cover both builds regardless of local credentials.
    if (withFirebase || providers.gradleProperty("includeOptionalPushNotices").isPresent) {
        implementation(platform(libs.firebase.bom))
        implementation(libs.firebase.messaging)
    }
    implementation(libs.media3.exoplayer)
    implementation(libs.media3.session)
    implementation(libs.coil.compose)
    implementation(libs.coil.network.okhttp)
    implementation(libs.haze.blur)
    debugImplementation(libs.androidx.compose.ui.tooling)

    testImplementation(libs.junit)

    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.androidx.compose.ui.test.junit4)
    androidTestImplementation(libs.androidx.test.espresso.core)
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.runner)
    debugImplementation(libs.androidx.compose.ui.test.manifest)
}

/**
 * Diagrams are drawn by the mermaid.js the web app ships (5 MB, too big to
 * keep in the repo twice), copied from its node_modules at build time.
 * Without `bun install` there, diagrams show as their source.
 */
abstract class CopyMermaid : DefaultTask() {
    @get:InputFile
    @get:Optional
    @get:PathSensitive(PathSensitivity.NONE)
    abstract val script: RegularFileProperty

    @get:OutputDirectory
    abstract val output: DirectoryProperty

    @TaskAction
    fun copy() {
        val out = output.get().asFile.resolve("mermaid").apply { deleteRecursively(); mkdirs() }
        val source = script.orNull?.asFile
        if (source == null || !source.exists()) {
            logger.warn("mermaid.min.js not found; run `bun install` in web for diagrams")
            return
        }
        source.copyTo(out.resolve("mermaid.min.js"))
    }
}

val copyMermaid = tasks.register<CopyMermaid>("copyMermaid") {
    val script = rootProject.file("../web/node_modules/mermaid/dist/mermaid.min.js")
    if (script.exists()) this.script.set(script)
}

androidComponents {
    onVariants { variant ->
        if (withFirebase) variant.sources.manifests.addStaticManifestFile("src/firebase/AndroidManifest.xml")
        variant.sources.assets?.addGeneratedSourceDirectory(copyMermaid, CopyMermaid::output)
    }
}
