import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// A chave de envio da Play: android/key.properties (storeFile relativo a android/app) — os dois fora do git.
val chaveDeEnvio = Properties()
val arquivoDaChaveDeEnvio = rootProject.file("key.properties")
if (arquivoDaChaveDeEnvio.exists()) {
    FileInputStream(arquivoDaChaveDeEnvio).use { chaveDeEnvio.load(it) }
}
// `flutter build appbundle` roda o bundleRelease; o `flutter build apk`, o assembleRelease.
val ehPacoteDaPlay = gradle.startParameter.taskNames.any { it.contains("bundle", ignoreCase = true) }
if (ehPacoteDaPlay && !arquivoDaChaveDeEnvio.exists()) {
    throw GradleException("O .aab da Play precisa da chave de envio: android/key.properties + o .jks (fora do git).")
}
val assinaComChaveDeEnvio = ehPacoteDaPlay && arquivoDaChaveDeEnvio.exists()

android {
    namespace = "com.dmsregem.regem_atendimento"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        // Os avisos locais (flutter_local_notifications 22) dependem do "desugaring" no Android.
        isCoreLibraryDesugaringEnabled = true
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        // App "Regem Atendimento" (Onda 2 da central de atendimento): separado do app do entregador.
        applicationId = "com.dmsregem.regem_atendimento"
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        // A chave de ENVIO da Play (upload.jks + key.properties, fora do git) — só para o pacote da Play (.aab).
        if (assinaComChaveDeEnvio) {
            create("envio") {
                keyAlias = chaveDeEnvio.getProperty("keyAlias")
                keyPassword = chaveDeEnvio.getProperty("keyPassword")
                storeFile = file(chaveDeEnvio.getProperty("storeFile"))
                storePassword = chaveDeEnvio.getProperty("storePassword")
            }
        }
    }

    buildTypes {
        release {
            // O APK de instalação direta sai com a chave de debug do PC (instala por cima nos aparelhos que já têm o app);
            // o .aab da Play sai com a chave de envio.
            signingConfig = if (assinaComChaveDeEnvio) signingConfigs.getByName("envio") else signingConfigs.getByName("debug")
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

dependencies {
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.4")
}

flutter {
    source = "../.."
}
