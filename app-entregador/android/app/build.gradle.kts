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
    namespace = "com.dmsregem.regem_entregador"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        // Os avisos do atendimento no celular (flutter_local_notifications 22, mig 391) dependem do "desugaring".
        isCoreLibraryDesugaringEnabled = true
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        // TODO: Specify your own unique Application ID (https://developer.android.com/studio/build/application-id.html).
        applicationId = "com.dmsregem.regem_entregador"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = flutter.minSdkVersion
        // A Play exige o alvo 36 (Android 16) em todo app novo e atualização desde 31/08/2026. Em 09/2026 o alvo 35 com o
        // geolocator_android 4.6.2 parou o envio da posição com o app minimizado (#439) e o app voltou ao 34; agora vai com o
        // geolocator 14 / geolocator_android 5.3 e o serviço da entrega só sobe com o app na frente (location.dart) — conferido
        // num celular com a tela apagada antes de ir à Play.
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
            // O APK de instalação direta sai SEMPRE com a chave de debug do PC (a dos aparelhos que já têm o app — instala por
            // cima, sem perder a fila offline; decisão do dono de 07/12/2026). O .aab da Play sai com a chave de envio.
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
