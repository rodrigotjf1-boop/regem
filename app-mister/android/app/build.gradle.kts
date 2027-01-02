import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
    // O plugin do Flutter vem depois dos do Android e do Kotlin.
    id("dev.flutter.flutter-gradle-plugin")
}

// A chave de envio da Play: android/key.properties (storeFile relativo a android/app) — os dois fora do git. Com ela, o APK e o .aab saem
// assinados por ela; sem ela, com a de debug do PC.
val chaveDeEnvio = Properties()
val arquivoDaChaveDeEnvio = rootProject.file("key.properties")
val temChaveDeEnvio = arquivoDaChaveDeEnvio.exists()
if (temChaveDeEnvio) {
    FileInputStream(arquivoDaChaveDeEnvio).use { chaveDeEnvio.load(it) }
}
// O pacote da Play (`flutter build appbundle`) com a chave de debug seria recusado só no envio: para aqui.
if (!temChaveDeEnvio && gradle.startParameter.taskNames.any { it.contains("bundle", ignoreCase = true) }) {
    throw GradleException("O .aab da Play precisa da chave de envio: android/key.properties + o .jks (fora do git).")
}

android {
    namespace = "com.dmsregem.regem_mister"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "com.dmsregem.regem_mister"
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        if (temChaveDeEnvio) {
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
            signingConfig = signingConfigs.getByName(if (temChaveDeEnvio) "envio" else "debug")
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}
