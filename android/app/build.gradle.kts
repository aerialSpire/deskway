plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

// The app's version follows the host's (the workspace Cargo.toml), so both report the same.
val hostVersion: String = Regex("""(?m)^version\s*=\s*"([^"]+)"""")
    .find(rootDir.resolve("../Cargo.toml").readText())!!.groupValues[1]

android {
    namespace = "com.deskway.host"
    compileSdk = 36
    // The NDK android/build-host.* builds the host program with; the app's build strips it.
    ndkVersion = "28.1.13356709"

    defaultConfig {
        applicationId = "com.deskway.host"
        minSdk = 30
        targetSdk = 36
        versionName = hostVersion
        versionCode = hostVersion.substringBefore('-').split('.')
            .fold(0) { code, part -> code * 1000 + part.toInt() }
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildTypes {
        release {
            // Unsigned: sign locally with apksigner (android/README.md).
            isMinifyEnabled = false
            signingConfig = null
        }
    }

    packaging {
        // The host program is run from the native library folder, so it must be extracted there.
        jniLibs.useLegacyPackaging = true
    }

    testOptions {
        // The bridge's lines, shared with the host's own tests.
        unitTests.all { it.systemProperty("bridgeContract", rootDir.resolve("bridge-contract.json").path) }
        unitTests.isIncludeAndroidResources = true
    }

    buildFeatures {
        compose = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    jvmToolchain(17)
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    testImplementation(libs.junit)
    // Android's org.json is a stub on the JVM; unit tests use the reference implementation.
    testImplementation(libs.json)
    // The screens, drawn without a device; the manifest has the empty activity they are drawn in.
    testImplementation(platform(libs.compose.bom))
    testImplementation(libs.compose.ui.test)
    testImplementation(libs.robolectric)
    debugImplementation(libs.compose.ui.test.manifest)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.test.junit)
}
