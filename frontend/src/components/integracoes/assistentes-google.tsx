'use client';

import { useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiAssistentes } from '@/lib/api-assistentes';
import {
  aLojaNoGoogle, avisoDoGoogle, COMO_DESLIGAR_AS_LIGACOES, comoEstaNoGoogle, conferidoEm, DOIS_HORARIOS, noGoogle, ondeSePreenche, sobreACorrecao, TROCA_O_DA_PORTA,
  type CartaoDosAssistentes, type FatoNaTela, type ItemDoGoogle, type PreviaNoGoogle,
} from '@/lib/assistentes-de-ia';
import { toast } from '@/lib/toast';
import { BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { Quadro, useDecisao } from '@/components/mister/autorizacoes/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';

// O LADO DO GOOGLE no cartão "Assistentes de IA" (fase VI2, mig 669; `mockups/regem-ia-do-dono.html`): como está a ligação de cada loja, um item lado a
// lado, a correção no Google com o PIN do presidente e as ligações automáticas dele. O que se lê no Google nunca entra no cadastro: quando é ele que está
// certo, a pessoa muda no Regem; e quando os dois estão (a hora do balcão lá, a da entrega aqui), ela deixa assim.

/** As recusas que dizem que a tela está velha: ela se relê em vez de repetir. */
const ESTA_VELHA: ReadonlySet<string> = new Set(['JA_ESTA_IGUAL', 'GOOGLE_DESLIGADO', 'GOOGLE_CAIU', 'SEM_CARDAPIO', 'SEM_CADASTRO', 'LOJA_NAO_ENCONTRADA']);

/** As lojas que não têm o que comparar, ou que não se leu agora. Uma linha para cada. */
export function AvisosDoGoogle({ c, aoLigar }: { c: CartaoDosAssistentes; aoLigar: () => void }) {
  const avisos = (c.google ?? []).flatMap((l) => {
    const a = avisoDoGoogle(l);
    return a ? [{ id: l.unidadeId, ...a }] : [];
  });
  if (!avisos.length) return null;
  const ligar = avisos.some((a) => a.ligar);
  return (
    <Faixa tom="neutro">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ul className="min-w-0 flex-1 basis-60 space-y-1">
          {avisos.map((a) => (
            <li key={a.id} className="break-words">
              {a.texto}
            </li>
          ))}
        </ul>
        {ligar &&
          (c.presidente ? (
            <Button type="button" size="sm" variant="outline" onClick={aoLigar}>
              Ligar o Google
            </Button>
          ) : (
            <span>Quem liga é o presidente.</span>
          ))}
      </div>
    </Faixa>
  );
}

/** "Como está" e "Como fica", ou "No Regem" e "No Google": o que vale sai com a borda. */
function LadoALado({ lados }: { lados: readonly { rotulo: string; texto: string; vale: boolean }[] }) {
  return (
    <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {lados.map((l) => (
        <div key={l.rotulo} className={`min-w-0 rounded-lg border p-3 ${l.vale ? 'border-ok bg-ok/10' : 'border-border bg-secondary'}`}>
          <dt className="text-xs font-semibold">{l.rotulo}</dt>
          <dd className="mt-1 break-words font-semibold">{l.texto}</dd>
        </div>
      ))}
    </dl>
  );
}

type DoItem = {
  f: FatoNaTela;
  c: CartaoDosAssistentes;
  varias: boolean;
  indo: string;
  aoPedir: (f: FatoNaTela) => void;
  aoPreencher: (f: FatoNaTela) => void;
  /** Com a marca, deixa a diferença como está; sem ela, volta a comparar. Diz se deu certo. */
  aoDeixar: (f: FatoNaTela, unidadeId: string, marca: string | null) => Promise<boolean>;
  aoMudar: () => void;
  aoFechar: () => void;
};

/** Um item: o do cadastro ao lado do que o Google mostra, e o que dá para fazer. */
export function GavetaDoItem({ f, c, varias, indo, aoPedir, aoPreencher, aoDeixar, aoMudar, aoFechar }: DoItem) {
  const [aberto, setAberto] = useState<'corrigir' | 'ele_esta_certo' | null>(null);
  const topo = comoEstaNoGoogle(f);
  const loja = aLojaNoGoogle(c, f);
  const igual = f.situacao === 'certo';
  const lido = conferidoEm(loja);
  const onde = ondeSePreenche(f);
  const correcao = f.correcao ? sobreACorrecao(f.correcao) : null;
  const deixar = async (marca: string | null) => {
    if (loja && (await aoDeixar(f, loja.unidadeId, marca))) aoFechar();
  };
  return (
    <Gaveta
      titulo={varias ? `${f.nome}, ${f.loja}` : f.nome}
      aoFechar={aoFechar}
      fecharNoFundo
      rodape={
        f.deixado && loja && c.presidente ? (
          <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={!!indo} onClick={() => void deixar(null)}>
            {indo ? 'Um instante…' : 'Voltar a comparar'}
          </Button>
        ) : igual || !loja ? undefined : c.presidente ? (
          <>
            {f.situacao === 'diferente' && (
              <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setAberto('ele_esta_certo')}>
                O Google está certo
              </Button>
            )}
            <Button type="button" className={BOTAO_DO_PE} onClick={() => setAberto('corrigir')}>
              Corrigir no Google
            </Button>
          </>
        ) : (
          <Button type="button" className={BOTAO_DO_PE} disabled={!!indo} onClick={() => aoPedir(f)}>
            Pedir ao presidente
          </Button>
        )
      }
    >
      <div className="space-y-4 text-sm">
        <Faixa tom={topo.tom} titulo={topo.titulo}>
          {topo.texto}
        </Faixa>
        {correcao && <Faixa tom={correcao.tom}>{correcao.texto}</Faixa>}
        <Secao titulo="Lado a lado">
          <LadoALado lados={[{ rotulo: 'No Regem', texto: f.noRegem, vale: true }, { rotulo: 'No Google', texto: noGoogle(f), vale: false }]} />
          {(!igual || f.deixado) && f.nota && <p className="break-words">{f.nota}</p>}
          <p className={texto2}>Vale o do Regem. Nunca uso o que li numa página.</p>
        </Secao>
        <Secao titulo="A conferência">
          <Pares>
            {lido && <Par rotulo="Conferido em">{lido}</Par>}
            <Par rotulo="Onde se muda no Regem">{onde.caminho}</Par>
          </Pares>
          {f.item === 'horario' && <p className={texto2}>O horário comparado é o da entrega.</p>}
        </Secao>
      </div>
      {aberto === 'corrigir' && loja && (
        <CorrigirNoGoogle
          item={f.item as ItemDoGoogle}
          unidadeId={loja.unidadeId}
          onde={varias ? `${f.nome}, ${f.loja}` : f.nome}
          aoFeito={() => {
            aoMudar();
            aoFechar();
          }}
          aoFechar={() => setAberto(null)}
        />
      )}
      {aberto === 'ele_esta_certo' && (
        <Dialogo
          titulo="O Google está certo?"
          aoFechar={() => setAberto(null)}
          rodape={
            <>
              <Button type="button" variant="outline" className={BOTAO_DO_PE} data-foco-inicial onClick={() => setAberto(null)}>
                Voltar
              </Button>
              {f.marca && (
                <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={!!indo} onClick={() => void deixar(f.marca ?? null)}>
                  {indo ? 'Um instante…' : 'Deixar assim'}
                </Button>
              )}
              <Button type="button" className={BOTAO_DO_PE} disabled={!!indo} onClick={() => aoPreencher(f)}>
                Abrir {onde.caminho.split(' › ').pop()}
              </Button>
            </>
          }
        >
          <div className="space-y-3 text-sm">
            <p>
              {f.contato
                ? `Eu não troco o telefone do cadastro pelo que li numa página. Se este número é mesmo seu, mude em ${onde.caminho}.`
                : `Se a entrega também mudou, mude no Regem, em ${onde.caminho}. O cardápio e o atendente seguem o que está lá.`}
            </p>
            {f.marca && (
              <p>
                <b>Ou deixe assim.</b> {DOIS_HORARIOS} Não mostro mais esta diferença, até um dos dois mudar.
              </p>
            )}
          </div>
        </Dialogo>
      )}
    </Gaveta>
  );
}

/** Uma correção de cada vez, com o antes e o depois lidos agora e o PIN naquela correção. */
function CorrigirNoGoogle({ item, unidadeId, onde, aoFeito, aoFechar }: { item: ItemDoGoogle; unidadeId: string; onde: string; aoFeito: () => void; aoFechar: () => void }) {
  const [previa, setPrevia] = useState<PreviaNoGoogle | null>(null);
  const [mudou, setMudou] = useState(false);
  // A mesma tentativa, repetida porque a resposta não chegou, é a mesma correção (V149). O que mudou no meio é outra.
  const [chave, setChave] = useState(() => crypto.randomUUID());
  const p = usePin(async () => {
    setPrevia(null);
    try {
      const r = await apiAssistentes.previa(unidadeId, item);
      setPrevia(r);
      return r.pin;
    } catch (e) {
      if (e instanceof ApiError && e.code && ESTA_VELHA.has(e.code)) {
        toast.error(handleApiError(e), 9000);
        aoFeito();
      }
      throw e;
    }
  });
  const d = useDecisao({ p, aoReler: aoFeito, pedeReler: ESTA_VELHA });
  const pronto = !!previa && p.completo && !p.travado;
  const mandar = () => {
    if (!pronto) return;
    setMudou(false);
    void d.mandar(
      () => apiAssistentes.corrigir({ chave, unidadeId, item, marca: previa.marca, pin: p.pin }),
      (r) => {
        if (r.situacao === 'mandada' || r.situacao === 'mandando' || r.situacao === 'confirmada') toast.success(r.mensagem);
        else toast.error(r.mensagem, 9000);
        aoFeito();
      },
      'Não consegui mandar ao Google agora.',
      (e) => {
        if (e.code !== 'MUDOU') return false;
        setMudou(true);
        setChave(crypto.randomUUID());
        p.abrir();
        return true;
      },
    );
  };
  return (
    <Quadro titulo="Corrigir no Google" botao="Corrigir" pronto={pronto} d={d} p={p} aoFechar={aoFechar} aoMandar={mandar}>
      <p className="break-words">{onde}.</p>
      {mudou && (
        <Faixa tom="aviso" titulo="Mudou desde que você abriu" aoVivo>
          Confira o antes e o depois de novo.
        </Faixa>
      )}
      {previa && (
        <>
          <LadoALado lados={[{ rotulo: 'Como está', texto: previa.de ?? 'Em branco', vale: false }, { rotulo: 'Como fica', texto: previa.para, vale: true }]} />
          <p className={texto2}>Sai do seu cadastro. Confiro na leitura seguinte se mudou mesmo.</p>
          {item !== 'telefone' && <Faixa tom="aviso">{TROCA_O_DA_PORTA}</Faixa>}
        </>
      )}
      <BlocoDoPin p={p} id="assistentes-pin-google" oQue="Corrigir no Google" aoConfirmar={mandar} />
    </Quadro>
  );
}

/** O Google liga ou manda mensagem à loja e publica a resposta. Isso só se desliga na conta do Google. */
export function AsLigacoesDoGoogle() {
  const [aberto, setAberto] = useState(false);
  return (
    <Secao titulo="As ligações do Google">
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <p className="min-w-0 flex-1 basis-60 break-words">O Google pode ligar ou mandar mensagem para confirmar o horário, e publicar a resposta no seu perfil. Só você muda isso.</p>
        <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={() => setAberto(true)}>
          Como desligar
        </Button>
      </div>
      {aberto && (
        <Dialogo
          titulo="As ligações do Google"
          aoFechar={() => setAberto(false)}
          rodape={
            <Button type="button" variant="outline" className={BOTAO_DO_PE} data-foco-inicial onClick={() => setAberto(false)}>
              Fechar
            </Button>
          }
        >
          <div className="space-y-3 text-sm">
            <p>No Perfil da Empresa, com a sua conta do Google:</p>
            <ol className="list-decimal space-y-1 pl-5">
              {COMO_DESLIGAR_AS_LIGACOES.map((passo) => (
                <li key={passo} className="break-words">
                  {passo}
                </li>
              ))}
            </ol>
            <p className={texto2}>Pode deixar as outras duas ligadas.</p>
          </div>
        </Dialogo>
      )}
    </Secao>
  );
}
