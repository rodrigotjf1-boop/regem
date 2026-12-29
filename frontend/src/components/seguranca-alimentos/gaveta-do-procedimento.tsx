'use client';

import { useId, useState } from 'react';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Selo } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import type { ApiError } from '@/lib/api';
import { apiEquipe } from '@/lib/api-seguranca-alimentos';
import { emItens, naoCabe, TETO_DO_TEXTO, TOM_DA_PECA, type GavetaDoProcedimento as Procedimento, type Peca, type ProcedimentoGravado } from '@/lib/seguranca-alimentos';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { AFaixa, BotaoDaLinha, CorpoDaGaveta, DeQuem, Dica, Fonte, TextoEmPartes, tratarOQueMudou, useGaveta, useToque } from './pecas';

// A GAVETA DO MANUAL E DE CADA PROCEDIMENTO (protótipo `mockups/regem-seguranca-dos-alimentos.html`, aba "Equipe e papéis"; SA-12): o
// rascunho com os dados da loja, que o presidente ou o gerente lê, muda e assina com o PIN de aprovação. O que a loja ainda não contou não
// é escrito: a gaveta pergunta. Assinar vale para o texto que está na tela: se ele mudou no meio, nada é assinado.

const CORPO = 'equipe-procedimento';
type Dialogo = 'responder' | 'texto' | 'assinar' | null;

export function GavetaDoProcedimento({
  peca,
  nome,
  lojaId,
  voltarPara,
  aoFechar,
  aoMudar,
}: {
  peca: Peca;
  nome: string;
  lojaId: string;
  voltarPara: string;
  aoFechar: () => void;
  aoMudar: () => void;
}) {
  const { estado, g, carregar, trocar } = useGaveta(() => apiEquipe.procedimento(peca, lojaId), 'Não consegui abrir este procedimento agora. Nada mudou.');
  const [dialogo, setDialogo] = useState<Dialogo>(null);
  const { parado, tocar } = useToque();

  const gravou = (r: ProcedimentoGravado) => {
    setDialogo(null);
    aoMudar();
    toast.success(r.feito);
    trocar(r.gaveta);
  };
  const mudou = (e: ApiError): boolean =>
    tratarOQueMudou<Procedimento>(e, {
      trocar,
      reler: carregar,
      aoFechar: () => {
        setDialogo(null);
        aoMudar();
      },
    });
  const mandar = () => {
    const pedido = uuid();
    void tocar(() => apiEquipe.mandarProcedimento(peca, { lojaId, pedido }), gravou, mudou);
  };
  const doPe = (p: Procedimento) =>
    p.acao === 'responder'
      ? { rotulo: 'Responder', aoClicar: () => setDialogo('responder') }
      : p.acao === 'assinar'
        ? { rotulo: 'Ler e assinar', aoClicar: () => setDialogo('assinar') }
        : p.acao === 'mandar'
          ? { rotulo: 'Mandar para quem falta', aoClicar: mandar }
          : null;
  const pe = g?.podeGravar ? doPe(g) : null;

  return (
    <>
      <Gaveta
        titulo={g?.nome ?? nome}
        aoFechar={aoFechar}
        media
        fecharNoFundo
        voltarPara={voltarPara}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            {pe && (
              <Button type="button" className={BOTAO_DO_PE} disabled={parado} onClick={pe.aoClicar}>
                {pe.rotulo}
              </Button>
            )}
          </>
        }
      >
        <CorpoDaGaveta estado={estado} lendo="Carregando o procedimento" tentar={carregar}>
          {(p) => (
            <div id={CORPO} tabIndex={-1} className="space-y-4 text-sm focus:outline-none">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 break-words">{p.loja.nome}</span>
                <Selo tom={TOM_DA_PECA[p.situacao]}>{p.chip}</Selo>
              </div>
              <AFaixa faixa={p.topo} />
              {p.assinado && (
                <Dica>
                  {`Versão ${p.assinado.versao}, assinada em ${p.assinado.em}${p.assinado.por ? ` por ${p.assinado.por}` : ''}.`}
                </Dica>
              )}
              {p.leitura && (
                <Secao titulo="Quem leu">
                  <p className="break-words">{p.leitura.texto}</p>
                  {p.leitura.faltam.length > 0 && <Dica>{`Falta: ${p.leitura.faltam.join(', ')}.`}</Dica>}
                </Secao>
              )}
              {p.perguntas.length > 0 && (
                <Secao titulo="As perguntas">
                  <ul className="space-y-2">
                    {p.perguntas.map((q) => (
                      <li key={q.chave} className="break-words">
                        <span className="block font-semibold">{q.texto}</span>
                        <span className="block">{q.resposta || 'Sem resposta ainda.'}</span>
                      </li>
                    ))}
                  </ul>
                  {p.podeGravar && p.acao !== 'responder' && <BotaoDaLinha rotulo="Mudar as respostas" de={p.nome} ocupado={parado} aoClicar={() => setDialogo('responder')} />}
                </Secao>
              )}
              {p.texto && (
                <Secao titulo={p.situacao === 'rascunho' ? 'O rascunho' : 'O que tem dentro'}>
                  {p.mudado && <Dica>Este é o texto que a loja escreveu, no lugar do pronto.</Dica>}
                  <TextoEmPartes partes={p.texto} />
                  {p.podeGravar && <BotaoDaLinha rotulo="Mudar o texto" de={p.nome} ocupado={parado} aoClicar={() => setDialogo('texto')} />}
                </Secao>
              )}
              {p.valendo && (
                <Secao titulo="O que a equipe tem hoje">
                  <Dica>{`A versão ${p.valendo.versao} continua valendo até você assinar a nova.`}</Dica>
                  <TextoEmPartes partes={p.valendo.texto} />
                </Secao>
              )}
              <Secao titulo="A regra">
                <p className="break-words">
                  {p.regra.texto}
                  <Fonte texto={p.regra.fonte} />
                </p>
              </Secao>
            </div>
          )}
        </CorpoDaGaveta>
      </Gaveta>
      {g && dialogo === 'responder' && <Responder p={g} lojaId={lojaId} aoFechar={() => setDialogo(null)} aoGravar={gravou} aoErro={mudou} />}
      {g?.texto && dialogo === 'texto' && <MudarOTexto p={g} lojaId={lojaId} aoFechar={() => setDialogo(null)} aoGravar={gravou} aoErro={mudou} />}
      {g?.texto && g.assinar && dialogo === 'assinar' && <Assinar p={g} lojaId={lojaId} aoFechar={() => setDialogo(null)} aoGravar={gravou} aoErro={mudou} />}
    </>
  );
}

interface PropsDoDialogo {
  p: Procedimento;
  lojaId: string;
  aoFechar: () => void;
  aoGravar: (r: ProcedimentoGravado) => void;
  aoErro: (e: ApiError) => boolean;
}

/** As perguntas: do que a loja disser sai o texto. Pode guardar uma parte e voltar depois. */
function Responder({ p, lojaId, aoFechar, aoGravar, aoErro }: PropsDoDialogo) {
  const id = useId();
  const envio = useEnvio();
  const [r, setR] = useState<Record<string, string>>(() => Object.fromEntries(p.perguntas.map((q) => [q.chave, q.resposta])));
  const mudou = p.perguntas.some((q) => r[q.chave].trim() !== q.resposta);
  const enviar = () => {
    const respostas = Object.fromEntries(p.perguntas.map((q) => [q.chave, r[q.chave].trim()]));
    const oQue = { lojaId, respostas, versao: p.versao };
    void envio.mandar(oQue, () => apiEquipe.responder(p.peca, oQue), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo="Responder" confirmar="Guardar" pronto={mudou} voltarPara={CORPO} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <DeQuem nome={p.nome} />
      <p className="break-words">Conte como a loja faz. O que não acontece aqui, eu não escrevo.</p>
      {p.perguntas.map((q, i) => (
        <div key={q.chave} className="space-y-1">
          <Label htmlFor={`${id}-${q.chave}`}>{q.texto}</Label>
          <textarea
            id={`${id}-${q.chave}`}
            rows={2}
            maxLength={TETO_DO_TEXTO.resposta}
            className={AREA_DE_TEXTO}
            value={r[q.chave]}
            onChange={(e) => setR((antes) => ({ ...antes, [q.chave]: e.target.value }))}
            aria-describedby={q.ajuda ? `${id}-${q.chave}-dica` : undefined}
            {...(i === 0 ? { 'data-foco-inicial': true } : {})}
          />
          {q.ajuda && (
            <p id={`${id}-${q.chave}-dica`} className="break-words text-xs">
              {q.ajuda}
            </p>
          )}
        </div>
      ))}
    </QuadroDoEnvio>
  );
}

/** O texto da loja no lugar do pronto: as mesmas partes, uma linha por item. */
function MudarOTexto({ p, lojaId, aoFechar, aoGravar, aoErro }: PropsDoDialogo) {
  const id = useId();
  const envio = useEnvio();
  const partes = p.texto ?? [];
  const [campos, setCampos] = useState(() => partes.map((s) => s.itens.join('\n')));
  const novo = partes.map((s, i) => ({ titulo: s.titulo, itens: emItens(campos[i]) }));
  const naoVai = naoCabe(novo);
  const mudou = JSON.stringify(novo) !== JSON.stringify(partes.map((s) => ({ titulo: s.titulo, itens: [...s.itens] })));
  const mandar = (texto: typeof novo | null) => {
    const oQue = { lojaId, texto, versao: p.versao };
    void envio.mandar(oQue, () => apiEquipe.mudarTexto(p.peca, oQue), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio
      titulo="Mudar o texto"
      confirmar="Guardar o texto"
      pronto={mudou && !naoVai}
      largura="lg"
      voltarPara={CORPO}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() => mandar(novo)}
    >
      <DeQuem nome={p.nome} />
      <p className="break-words">Escreva como a loja faz de verdade, uma linha para cada coisa. Depois de mudar, é preciso assinar de novo.</p>
      {partes.map((s, i) => (
        <div key={s.titulo} className="space-y-1">
          <Label htmlFor={`${id}-${i}`}>{s.titulo}</Label>
          <textarea
            id={`${id}-${i}`}
            rows={Math.min(8, Math.max(3, s.itens.length + 1))}
            className={AREA_DE_TEXTO}
            value={campos[i]}
            onChange={(e) => setCampos((antes) => antes.map((v, k) => (k === i ? e.target.value : v)))}
            {...(i === 0 ? { 'data-foco-inicial': true } : {})}
          />
        </div>
      ))}
      {naoVai && (
        <p role="status" className="break-words font-semibold">
          {naoVai}
        </p>
      )}
      {p.mudado && (
        <div className="space-y-2">
          <Dica>O texto pronto se refaz com os dados de hoje da loja. O que você escreveu sai.</Dica>
          <Button type="button" size="sm" variant="outline" className="h-auto min-h-10 whitespace-normal" disabled={envio.enviando} onClick={() => mandar(null)}>
            Voltar ao texto pronto
          </Button>
        </div>
      )}
    </QuadroDoEnvio>
  );
}

function Assinar({ p, lojaId, aoFechar, aoGravar, aoErro }: PropsDoDialogo) {
  const id = useId();
  const pin = usePin(apiEquipe.pin);
  const envio = useEnvio(pin);
  const enviar = () => {
    if (!pin.completo) return;
    const oQue = { lojaId, versao: p.versao };
    void envio.mandar(oQue, (pedido) => apiEquipe.assinar(p.peca, { ...oQue, pin: pin.pin, pedido }), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo="Assinar" confirmar="Assinar" pronto={pin.completo} voltarPara={CORPO} envio={envio} p={pin} aoFechar={aoFechar} aoEnviar={enviar}>
      <div className="space-y-3 focus:outline-none" tabIndex={-1} data-foco-inicial>
        <DeQuem nome={p.nome} />
        <p className="break-words font-semibold">Você leu o rascunho e a loja faz assim?</p>
        <Pares>
          <Par rotulo="Vale a partir de">{p.assinar?.valeDesde}</Par>
          <Par rotulo="Quem lê">{p.assinar?.quemLe}</Par>
        </Pares>
      </div>
      {p.texto && (
        <details className="rounded-md border border-border p-3">
          <summary className="min-h-6 cursor-pointer font-semibold">Ler de novo antes de assinar</summary>
          <div className="mt-3">
            <TextoEmPartes partes={p.texto} />
          </div>
        </details>
      )}
      <BlocoDoPin p={pin} id={`${id}-pin`} oQue="Assinar" aoConfirmar={enviar} />
    </QuadroDoEnvio>
  );
}
