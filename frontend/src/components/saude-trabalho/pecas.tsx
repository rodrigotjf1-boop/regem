'use client';

import { handleApiError, type ApiError } from '@/lib/api';
import { apiSaude } from '@/lib/api-saude-trabalho';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import type { Anotado, Botao, ComoConfirma, DialogosDaPessoa, GavetaDaPessoa, LinhaDaGaveta, Mandado } from '@/lib/saude-trabalho';
import { toast } from '@/lib/toast';
import { SeloDoPrazo } from '@/components/prazos-pessoas/pecas';
import { ACEITA_COMPROVANTE, CampoDoArquivo, recusaDoComprovante } from '@/components/prazos-pessoas/quadro-do-envio';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';

// AS PEÇAS DA SAÚDE E SEGURANÇA: a linha com os botões que o servidor mandou, a foto do papel assinado e o que todo diálogo da pessoa recebe.
// Nenhuma regra aqui: o selo, a frase e os botões chegam prontos, já com a régua de quem olha.

export function Dica({ children }: { children: React.ReactNode }) {
  return <p className={`break-words text-sm ${texto2}`}>{children}</p>;
}

/** "Téo Lima, auxiliar de cozinha.": de quem é o diálogo. */
export function DeQuem({ g, children }: { g: Pick<GavetaDaPessoa, 'nome' | 'funcao'>; children?: React.ReactNode }) {
  return (
    <p className="break-words">
      <b>{g.nome}</b>
      {g.funcao && `, ${g.funcao.charAt(0).toLowerCase()}${g.funcao.slice(1)}`}. {children}
    </p>
  );
}

/** O que todo diálogo da pessoa recebe. `alvo`: a peça, o treino ou a anotação de que o botão fala. */
export interface PropsDoDialogo {
  g: GavetaDaPessoa;
  d: DialogosDaPessoa;
  alvo: string | null;
  linha: LinhaDaGaveta | null;
  voltarPara: string;
  aoFechar: () => void;
  /** `aviso`: o que não deu no mesmo toque (a foto que não foi, com o treino já guardado). */
  aoGravar: (r: Anotado | Mandado, aviso?: string) => void;
  /** Verdadeiro: o que se via não vale mais, e a gaveta já cuidou disso. */
  aoErro: (e: ApiError) => boolean;
}

/** Uma linha da gaveta: o que é e o selo no alto, e os botões que valem agora. O que a linha pede vem cheio; os outros, como links. */
export function LinhaComBotoes({ l, parada, aoTocar }: { l: LinhaDaGaveta; parada: boolean; aoTocar: (b: Botao, l: LinhaDaGaveta) => void }) {
  const pede = l.botoes.filter((b) => b.destaque);
  const outros = l.botoes.filter((b) => !b.destaque);
  return (
    <li className="space-y-1 py-3 first:pt-0 last:pb-0" data-linha={l.chave}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <b className="block break-words">{l.titulo}</b>
          <span className={`block break-words text-sm ${texto2}`}>{l.texto}</span>
        </div>
        {(l.selo || pede.length > 0) && (
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            {l.selo && <SeloDoPrazo tom={l.selo.tom}>{l.selo.texto}</SeloDoPrazo>}
            {pede.map((b) => (
              <Button key={b.rotulo} type="button" size="sm" variant="outline" className="h-auto min-h-10 whitespace-normal" disabled={parada} aria-label={`${b.rotulo}: ${l.titulo}`} onClick={() => aoTocar(b, l)}>
                {b.rotulo}
              </Button>
            ))}
          </div>
        )}
      </div>
      {outros.length > 0 && (
        <div className="-ml-2 flex flex-wrap">
          {outros.map((b) => (
            <button
              key={b.rotulo}
              type="button"
              disabled={parada}
              aria-label={`${b.rotulo}: ${l.titulo}`}
              onClick={() => aoTocar(b, l)}
              className={`min-h-10 max-w-full break-words rounded-md px-2 text-left text-sm font-semibold underline underline-offset-2 hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${texto2}`}
            >
              {b.rotulo}
            </button>
          ))}
        </div>
      )}
    </li>
  );
}

export function Linhas({ linhas, parada, aoTocar }: { linhas: readonly LinhaDaGaveta[]; parada: boolean; aoTocar: (b: Botao, l: LinhaDaGaveta) => void }) {
  return (
    <ul className="divide-y divide-border">
      {linhas.map((l) => (
        <LinhaComBotoes key={l.chave} l={l} parada={parada} aoTocar={aoTocar} />
      ))}
    </ul>
  );
}

// ─── A foto do papel assinado ───────────────────────────────────────────────

/** A lista do treino ou o recibo da entrega. O papel do exame não tem onde entrar, e por isso não há este campo nele. */
export function CampoDaFoto({ id, rotulo, foto, aoEscolher, desligado }: { id: string; rotulo: string; foto: File | null; aoEscolher: (f: File | null) => void; desligado?: boolean }) {
  return <CampoDoArquivo id={id} rotulo={rotulo} dica="Foto (JPG, PNG ou WebP) ou PDF, até 10 MB." aceita={ACEITA_COMPROVANTE} arquivo={foto} recusa={recusaDoComprovante} aoEscolher={aoEscolher} desligado={desligado} />;
}

/**
 * A foto vai depois da anotação, no mesmo toque: o servidor a prende à linha que acabou de gravar. Se ela não for, a anotação fica, e quem
 * anotou lê onde mandar de novo.
 */
export async function comAFoto(pessoa: string, confirma: ComoConfirma, anotado: Anotado, foto: File | null): Promise<{ r: Anotado; aviso?: string }> {
  if (!foto || !anotado.anotacao) return { r: anotado };
  try {
    const r = await apiSaude.guardarPapel(pessoa, anotado.anotacao, foto);
    return { r: confirma === 'papel' ? r : { ...r, feito: `${anotado.feito} ${r.feito}` } };
  } catch (e) {
    return { r: anotado, aviso: `A foto não foi guardada: ${handleApiError(e, 'a resposta não chegou.')} Mande de novo pela linha desta anotação, na gaveta.` };
  }
}

/** Abre a foto em outra aba, que nasce no toque: aberta depois da leitura, o navegador a barra. Barrada, a foto é baixada. */
export async function verPapel(pessoa: string, papel: string): Promise<void> {
  const aba = window.open('', '_blank');
  try {
    const { blob, nome } = await apiSaude.papel(pessoa, papel);
    if (!aba) return baixarAnexo(blob, nome);
    const url = URL.createObjectURL(blob);
    aba.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    aba?.close();
    toast.error(handleApiError(e, 'Não consegui abrir a foto agora. Tente de novo.'));
  }
}
