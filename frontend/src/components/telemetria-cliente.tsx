'use client';
import { useEffect } from 'react';
import { api } from '@/lib/api';
import { ehPedacoVelho, recarregarPorPedacoVelho, sessaoDaAba } from '@/lib/pedaco-velho';

// As páginas abertas por um código no caminho (a admissão `/a/`, o Mister `/m/` e `/m/r/`, o PIN `/p/`, a visualização
// `/v/`, o entregador `/e/`, o pedido `/r/`, a página do trabalhador `/t/`, a cópia dos dados `/d/` e a do escritório do
// contador `/k/` e a escolha do horário da entrevista `/h/`): o código vale como credencial e nunca vai à telemetria. A consulta e o `#…` também não vão. O servidor mascara
// de novo o que chegar (`paginaParaLog`, `backend/src/common/url-para-log.ts`).
const CODIGO_NA_PAGINA = /^(\/(?:a|m\/r|m|p|v|e|r|t|d|k|h)\/)[^/]+/i;
export function paginaSemCodigo(origem: string, caminho: string): string {
  return origem + caminho.replace(CODIGO_NA_PAGINA, '$1***');
}

// Captura erros do NAVEGADOR (window.onerror + promessas rejeitadas) e envia pra
// telemetria — assim a distribuição enxerga também os erros de tela do cliente, não
// só os de API. Fire-and-forget, com dedup em memória (não floda se uma tela quebra).
export default function TelemetriaCliente() {
  useEffect(() => {
    const enviado = new Set<string>();
    const reportar = (mensagem: string, stack?: string) => {
      try {
        if (!mensagem) return;
        const key = mensagem.slice(0, 140);
        if (enviado.has(key)) return;
        enviado.add(key);
        api
          .telemetriaCliente({
            mensagem: mensagem.slice(0, 800),
            stack: stack ? String(stack).slice(0, 4000) : undefined,
            url: typeof location !== 'undefined' ? paginaSemCodigo(location.origin, location.pathname) : undefined,
            userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : undefined,
          })
          .catch(() => {});
      } catch {
        /* nunca deixa o handler de erro gerar outro erro */
      }
    };
    // Pedaço velho da tela depois de uma atualização: recarrega UMA vez em vez de reportar (achado do vigia, 10/12/2026;
    // `lib/pedaco-velho.ts`). Se voltar logo depois da recarga, é erro de verdade e segue para a telemetria.
    const recarregouPorPedaco = (mensagem: unknown, nome: unknown) =>
      ehPedacoVelho(mensagem, nome) && recarregarPorPedacoVelho(sessaoDaAba(), () => window.location.reload());
    const onErr = (e: ErrorEvent) => {
      if (recarregouPorPedaco(e?.message, (e as any)?.error?.name)) return;
      reportar(String(e?.message || 'erro'), (e as any)?.error?.stack);
    };
    const onRej = (e: PromiseRejectionEvent) => {
      const r: any = e?.reason;
      if (recarregouPorPedaco(r?.message ?? r, r?.name)) return;
      reportar('unhandledrejection: ' + String(r?.message ?? r ?? 'rejeição'), r?.stack);
    };
    window.addEventListener('error', onErr);
    window.addEventListener('unhandledrejection', onRej);
    return () => {
      window.removeEventListener('error', onErr);
      window.removeEventListener('unhandledrejection', onRej);
    };
  }, []);
  return null;
}
