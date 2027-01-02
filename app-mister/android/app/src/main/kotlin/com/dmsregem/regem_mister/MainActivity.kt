package com.dmsregem.regem_mister

import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.WindowManager
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.util.concurrent.Executors

/** A digital (local_auth) pede a FlutterFragmentActivity. */
class MainActivity : FlutterFragmentActivity() {
    // O cofre de chaves do celular pode levar segundos (o chip separado, na criação): fora da linha da tela.
    private val fila = Executors.newSingleThreadExecutor()
    private val tela = Handler(Looper.getMainLooper())
    private val chave = ChaveDoAparelho()

    private var comPin = false
    private var comDigital = false

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        val mensageiro = flutterEngine.dartExecutor.binaryMessenger

        MethodChannel(mensageiro, "regem/chave").setMethodCallHandler { chamada, resposta ->
            fila.execute {
                try {
                    val r: Any? = when (chamada.method) {
                        "publica" -> chave.publica()
                        "criar" -> chave.criar()
                        "assinar" -> chave.assinar(chamada.argument<String>("texto")!!)
                        "apagar" -> { chave.apagar(); null }
                        else -> { tela.post { resposta.notImplemented() }; return@execute }
                    }
                    tela.post { resposta.success(r) }
                } catch (e: Exception) {
                    // Só o tipo do erro: a mensagem do Android pode trazer o apelido da chave.
                    tela.post { resposta.error("CHAVE", e.javaClass.simpleName, null) }
                }
            }
        }

        MethodChannel(mensageiro, "regem/tela").setMethodCallHandler { chamada, resposta ->
            when (chamada.method) {
                "comPin" -> { comPin = chamada.arguments as Boolean; proteger(); resposta.success(null) }
                "comDigital" -> { comDigital = chamada.arguments as Boolean; proteger(); resposta.success(null) }
                "nome" -> resposta.success(nomeDoCelular())
                else -> resposta.notImplemented()
            }
        }
    }

    /**
     * Com o PIN na tela, nada de foto, gravação nem espelho. Com a digital ligada, o app não aparece na lista de recentes: do Android 13 em
     * diante só a prévia some; antes dele o único jeito é o mesmo bloqueio do PIN.
     */
    private fun proteger() {
        val soAPrevia = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
        if (soAPrevia) setRecentsScreenshotEnabled(!comDigital)
        if (comPin || (comDigital && !soAPrevia)) {
            window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
    }

    /** "Samsung SM-A155M": a marca e o modelo, para a lista dos celulares. Nunca o nome que a pessoa deu a ele. */
    private fun nomeDoCelular(): String {
        val marca = Build.MANUFACTURER.replaceFirstChar { it.uppercase() }
        return if (Build.MODEL.startsWith(Build.MANUFACTURER, ignoreCase = true)) Build.MODEL else "$marca ${Build.MODEL}"
    }

    override fun onDestroy() {
        fila.shutdown()
        super.onDestroy()
    }
}
