import { handleApiError } from '@/lib/api';
import { apiPrazos } from '@/lib/api-prazos-pessoas';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import type { Papel } from '@/lib/prazos-pessoas';
import { toast } from '@/lib/toast';

// O PAPEL PARA IMPRIMIR (o aviso de férias, a renovação e o fim da experiência) e o COMPROVANTE da rescisão. A janela nasce no clique: aberta
// depois da leitura, o navegador a trataria como uma que ninguém pediu. O texto vem do servidor e entra escapado: nome de gente é dado.

const esc = (t: string): string => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/** A folha em A4, uma por via. Cada um assina e escreve o dia: é ele que prova quando o papel foi entregue. */
export function folhaDoPapel(p: Papel): string {
  const via = (n: number) => `<section>
<h1>${esc(p.titulo)}</h1>
<dl>${p.linhas.map((l) => `<div><dt>${esc(l.nome)}</dt><dd>${esc(l.valor)}</dd></div>`).join('')}</dl>
${p.texto.map((t) => `<p>${esc(t)}</p>`).join('\n')}
<div class="assina">${p.assinaturas.map((a) => `<div><p>${esc(a)}</p><p>Em ____ / ____ / ________</p></div>`).join('')}</div>
<footer><span>${esc(p.aoPe)}</span><span>Via ${n} de ${p.vias}</span></footer>
</section>`;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(p.titulo)}</title><style>
@page{size:A4;margin:18mm}
*{box-sizing:border-box}
body{margin:0;font:12pt/1.5 system-ui,Arial,sans-serif;color:#000}
section{page-break-after:always;break-after:page}
section:last-of-type{page-break-after:auto;break-after:auto}
h1{font-size:16pt;margin:0 0 12pt}
dl{margin:0 0 12pt}
dl div{display:flex;gap:8pt;padding:3pt 0;border-bottom:.5pt solid #bbb}
dt{flex:0 0 38%;font-weight:700}
dd{margin:0;flex:1;overflow-wrap:anywhere}
.assina{display:flex;gap:24pt;margin-top:48pt}
.assina div{flex:1;border-top:.75pt solid #000;padding-top:4pt;text-align:center;font-size:10pt}
.assina p{margin:0 0 6pt}
footer{display:flex;justify-content:space-between;gap:12pt;margin-top:24pt;font-size:9pt;color:#444}
</style></head><body>${Array.from({ length: Math.max(1, p.vias) }, (_, i) => via(i + 1)).join('\n')}
<script>window.onload=function(){setTimeout(function(){window.print()},300)}</script></body></html>`;
}

/** Lê o papel do prazo e abre pronto para imprimir. A leitura não grava nada: "Entreguei o papel" é outro botão. */
export async function imprimirPapel(id: string) {
  const janela = window.open('', '_blank');
  if (!janela) {
    toast.error('Permita pop-ups para imprimir o papel.');
    return;
  }
  janela.document.write('<p style="font-family:system-ui">Preparando o papel…</p>');
  try {
    const papel = await apiPrazos.papel(id);
    janela.document.open();
    janela.document.write(folhaDoPapel(papel));
    janela.document.close();
  } catch (e) {
    janela.close();
    toast.error(handleApiError(e, 'Não consegui preparar o papel agora. Tente de novo.'));
  }
}

/** Abre o comprovante em outra aba; com a aba bloqueada, baixa com o nome que o servidor deu. */
export async function verComprovante(id: string) {
  const aba = window.open('', '_blank');
  try {
    const { blob, nome } = await apiPrazos.comprovante(id);
    if (!aba) {
      baixarAnexo(blob, nome);
      return;
    }
    const url = URL.createObjectURL(blob);
    aba.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    aba?.close();
    toast.error(handleApiError(e, 'Não consegui abrir o comprovante agora. Tente de novo.'));
  }
}
