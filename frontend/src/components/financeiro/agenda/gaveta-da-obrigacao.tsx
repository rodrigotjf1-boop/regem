'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiAgenda } from '@/lib/api-agenda-obrigacoes';
import {
  botoesDaObrigacao,
  soPorPix,
  TOM_DA_FAIXA,
  TOM_DA_SITUACAO,
  TOM_DO_CHIP,
  valorEscrito,
  type AcaoDaObrigacao,
  type ComGuia,
  type Fonte,
  type GuiaNaTela,
  type ObrigacaoAberta,
} from '@/lib/agenda-obrigacoes';
import { diaBr, emReais } from '@/lib/contas-a-pagar';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { useAvisarOPresidente } from '../contas/avisar';
import { BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '../contas/pecas';
import { AContaDaJanela } from './a-conta-da-janela';
import { AGuia } from './a-guia';
import { VerArquivo } from './arquivo';
import { DialogoDaAgenda, type DialogoAberto } from './dialogos';

// A GAVETA DE UMA OBRIGAÇÃO (protótipo `mockups/regem-agenda-obrigacoes.html`, "Abrir"): o que é, a data com a regra do dia sem banco e o
// último dia seguro, quanto, quem faz, a guia contra a agenda, o lançamento e o pagamento, o que acontece se atrasar, de onde vem a data e
// o que aconteceu. Tudo sai pronto do servidor, já com a régua de quem olha. No pé, só as ações que ele devolveu.

type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string } | { tipo: 'fora'; msg: string } | { tipo: 'pronto'; o: ObrigacaoAberta };

function Fontes({ fontes }: { fontes: readonly Fonte[] }) {
  if (!fontes.length) return null;
  return (
    <ul className="space-y-1.5 text-sm">
      {fontes.map((f) => (
        <li key={f.id}>
          <a href={f.url} target="_blank" rel="noopener noreferrer" className="break-words underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {f.nome}
          </a>
          <span className={`block text-xs ${texto2}`}>Lida em {diaBr(f.lidaEm)}</span>
        </li>
      ))}
    </ul>
  );
}
const Detalhe = ({ children }: { children: React.ReactNode }) => <span className={`block text-xs ${texto2}`}>{children}</span>;

function AData({ o }: { o: ObrigacaoAberta }) {
  const d = o.data;
  return (
    <Secao titulo="A data">
      <Pares>
        <Par rotulo="Data">
          <b>{o.abre ? `De ${diaBr(o.abre)} a ${diaBr(o.vence)}` : diaBr(o.vence)}</b>
          <Detalhe>{o.quando}</Detalhe>
        </Par>
        <Par rotulo="A regra">{d.regra}</Par>
        {d.destaVez && <Par rotulo="Desta vez">{d.destaVez}</Par>}
        {d.contadorDisse && <Par rotulo="O contador disse">{d.contadorDisse}</Par>}
        {d.ultimoDiaSeguro && <Par rotulo="Último dia seguro">{d.ultimoDiaSeguro.texto}</Par>}
        {d.confirmar && <Par rotulo="A confirmar">{d.confirmar}</Par>}
      </Pares>
    </Secao>
  );
}

function Quanto({ o }: { o: ObrigacaoAberta }) {
  if (o.quemFaz === 'janela') return null;
  if (!o.quanto)
    return (
      <Secao titulo="Quanto">
        <p className="text-sm">Sem valor: é uma declaração.</p>
      </Secao>
    );
  const f = o.folha;
  return (
    <Secao titulo="Quanto">
      <Pares>
        <Par rotulo="Valor">
          <b>{valorEscrito(o.quanto)}</b>
          <Detalhe>{o.quanto.de}</Detalhe>
        </Par>
        {f && f.brutaCentavos !== null && <Par rotulo="Folha bruta">{emReais(f.brutaCentavos)}</Par>}
      </Pares>
    </Secao>
  );
}

export function GavetaDaObrigacao({ id, aoFechar, aoMudar, aoEnviarGuia, aoVerNasContas, aoAjustes }: {
  id: string;
  aoFechar: () => void;
  /** A obrigação mudou por aqui: a lista e os quadros precisam ser lidos de novo. */
  aoMudar: () => void;
  aoEnviarGuia: (o: ComGuia) => void;
  aoVerNasContas: (contaId: string | null) => void;
  aoAjustes: () => void;
}) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [dialogo, setDialogo] = useState<DialogoAberto | null>(null);
  const ler = useRef(soAMaisNova()).current;
  const carregar = useCallback(() => {
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'carregando' }));
    void ler(
      () => apiAgenda.ver(id),
      (o) => setEstado({ tipo: 'pronto', o }),
      (e) =>
        setEstado(
          e instanceof ApiError && e.status === 404
            ? { tipo: 'fora', msg: handleApiError(e, 'Esta obrigação não está mais na agenda.') }
            : { tipo: 'erro', msg: handleApiError(e, 'Não consegui abrir esta obrigação agora.') },
        ),
    );
  }, [id, ler]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);
  // O gerente só pede: a gaveta é lida de novo para "O que aconteceu" mostrar o pedido.
  const { avisando, avisar } = useAvisarOPresidente(carregar);

  const o = estado.tipo === 'pronto' ? estado.o : null;
  const guias = o?.guia?.guias ?? [];
  const paraLancar = guias.find((g) => g.acoes.includes('lancar'));
  // Com a guia pronta para lançar, é ela que pede a pessoa: os outros botões ficam ao lado. O que está em Contas a pagar e não aparece
  // nesta loja não ganha um caminho que não chega.
  const botoes = (o ? botoesDaObrigacao(o) : [])
    .filter((b) => b.acao !== 'ver_em_contas' || !o?.contaEm)
    .map((b, i) => (b.tom === 'perigo' ? b : { ...b, tom: i === 0 && !paraLancar ? ('principal' as const) : ('normal' as const) }));
  const nasContas = (g?: GuiaNaTela) => aoVerNasContas(g?.contaId ?? guias.find((x) => x.contaId)?.contaId ?? null);
  const tocar = (acao: AcaoDaObrigacao) => {
    if (!o) return;
    if (acao === 'enviar_guia') aoEnviarGuia({ id: o.id, nome: o.nome, escopo: o.escopo });
    else if (acao === 'ver_em_contas') nasContas();
    else if (acao === 'avisar_presidente') void avisar(() => apiAgenda.avisarPresidente(o.id));
    else
      setDialogo({
        qual: ({ informar_folha: 'folha', dar_baixa: 'baixa', desfazer_baixa: 'desfazer_baixa', juntar_recibo: 'recibo', desfazer_recibo: 'desfazer_recibo', perguntar: 'perguntar' } as const)[acao],
      });
  };

  let corpo: React.ReactNode;
  if (estado.tipo === 'carregando')
    corpo = (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando a obrigação…
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  else if (estado.tipo !== 'pronto')
    corpo = (
      <div role="alert" className="space-y-3 text-sm">
        <p className="break-words">{estado.msg}</p>
        {estado.tipo === 'erro' && (
          <Button type="button" variant="outline" onClick={carregar}>
            Tentar de novo
          </Button>
        )}
      </div>
    );
  else {
    const x = estado.o;
    corpo = (
      <div className="space-y-4" data-obrigacao={x.situacao}>
        <div className="space-y-2">
          <p className="break-words text-sm">
            {x.sub} · {x.escopo}
          </p>
          <div className="flex flex-wrap gap-1.5">
            <Selo tom={TOM_DA_SITUACAO[x.situacao]} quebrar>
              {x.rotulo}
            </Selo>
            {x.chips.map((c) => (
              <Selo key={c.tipo} tom={TOM_DO_CHIP[c.tipo]} quebrar>
                {c.nome}
              </Selo>
            ))}
          </div>
        </div>
        <Faixa tom={TOM_DA_FAIXA[x.faixa.tom]} titulo={x.faixa.titulo}>
          {x.faixa.texto}
        </Faixa>
        <Secao titulo="O que é">
          <p className="break-words text-sm">{x.oQueE}</p>
        </Secao>
        <AData o={x} />
        <Quanto o={x} />
        <Secao titulo="Quem faz">
          <p className="break-words text-sm">{x.quem}</p>
        </Secao>
        {x.guia && (
          <Secao titulo="A guia">
            <p className="break-words text-sm">{x.guia.texto}</p>
            {x.guia.guias.map((g) => (
              <div key={g.id ?? g.titulo} className="min-w-0 rounded-md border border-border p-3 text-sm">
                <AGuia g={g} soPix={soPorPix(x.id)}>
                  {(g.acoes.includes('lancar_com_o_contador') || g.acoes.includes('descartar') || (g.acoes.includes('ver_em_contas') && !x.contaEm)) && (
                    <div className="flex flex-wrap gap-2">
                      {g.acoes.includes('lancar_com_o_contador') && (
                        <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setDialogo({ qual: 'lancar', guia: g })}>
                          O contador confirmou: lançar
                        </Button>
                      )}
                      {g.acoes.includes('descartar') && (
                        <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setDialogo({ qual: 'descartar', guia: g })}>
                          Descartar a guia
                        </Button>
                      )}
                      {g.acoes.includes('ver_em_contas') && !x.contaEm && (
                        <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => nasContas(g)}>
                          Abrir esta conta
                        </Button>
                      )}
                    </div>
                  )}
                </AGuia>
              </div>
            ))}
          </Secao>
        )}
        {x.pagamento && (
          <Secao titulo="O lançamento e o pagamento">
            <Pares>
              {x.pagamento.map((p) => (
                <Par key={p.titulo} rotulo={p.titulo}>
                  {p.valor}
                  {p.detalhe && <Detalhe>{p.detalhe}</Detalhe>}
                </Par>
              ))}
            </Pares>
            {x.contaEm && (
              <Faixa tom="neutro">
                {x.contaEm.loja
                  ? `Para ver esta conta em Contas a pagar, escolha "${x.contaEm.loja}" no alto da página.`
                  : 'Esta conta não está em nenhuma loja aberta, e Contas a pagar só mostra as da loja escolhida no alto. Quando pagar, conte ao Mister: ele dá a baixa.'}
              </Faixa>
            )}
            {x.comprovanteRef && <VerArquivo url={x.comprovanteRef}>Ver o comprovante</VerArquivo>}
          </Secao>
        )}
        {x.reciboRef && (
          <Secao titulo="O recibo">
            <VerArquivo url={x.reciboRef}>Ver o recibo</VerArquivo>
          </Secao>
        )}
        {x.extras.map((e) => (
          <Secao key={e.titulo} titulo={e.titulo}>
            {e.textos.length > 1 ? (
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {e.textos.map((t) => (
                  <li key={t} className="break-words">
                    {t}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="break-words text-sm">{e.textos[0]}</p>
            )}
          </Secao>
        ))}
        {x.quemFaz === 'janela' && x.presidente && <AContaDaJanela id={x.id} />}
        {x.seAtrasar && (
          <Secao titulo="Se atrasar">
            <p className="break-words text-sm">{x.seAtrasar.texto}</p>
            <Fontes fontes={x.seAtrasar.fontes} />
          </Secao>
        )}
        <Secao titulo="De onde vem a data">
          {x.deOnde.texto && <p className="break-words text-sm">{x.deOnde.texto}</p>}
          <Fontes fontes={x.deOnde.fontes} />
          {x.deOnde.contador && (
            <Pares>
              <Par rotulo="Com o contador">
                {x.deOnde.contador.texto}
                {x.deOnde.contador.detalhe && <Detalhe>{x.deOnde.contador.detalhe}</Detalhe>}
              </Par>
            </Pares>
          )}
        </Secao>
        <Secao titulo="O que aconteceu">
          {x.oQueAconteceu.length ? (
            <ol className="space-y-2 text-sm">
              {x.oQueAconteceu.map((e, i) => (
                <li key={`${e.em}-${i}`} className="break-words border-l-2 border-border pl-3">
                  {e.texto}
                </li>
              ))}
            </ol>
          ) : (
            <p className={`text-sm ${texto2}`}>Nada ainda.</p>
          )}
        </Secao>
      </div>
    );
  }

  return (
    <>
      <Gaveta
        titulo={o?.nome ?? 'Obrigação'}
        aoFechar={aoFechar}
        voltarPara="agenda-titulo"
        media
        fecharNoFundo
        rodape={
          <>
            {!paraLancar && !botoes.some((b) => b.tom === 'principal') && (
              <Button type="button" variant="outline" onClick={aoFechar}>
                Fechar
              </Button>
            )}
            {botoes.map((b) => (
              <Button
                key={b.acao}
                type="button"
                variant={b.tom === 'principal' ? 'default' : b.tom === 'perigo' ? 'destructive' : 'outline'}
                className={BOTAO_DO_PE}
                disabled={b.acao === 'avisar_presidente' && avisando}
                onClick={() => tocar(b.acao)}
              >
                {b.acao === 'avisar_presidente' && avisando ? 'Um instante…' : b.rotulo}
              </Button>
            ))}
            {paraLancar && (
              <Button type="button" className={BOTAO_DO_PE} onClick={() => setDialogo({ qual: 'lancar', guia: paraLancar })}>
                Lançar com o PIN
              </Button>
            )}
          </>
        }
      >
        {corpo}
      </Gaveta>
      {dialogo && o && (
        <DialogoDaAgenda
          aberto={dialogo}
          o={o}
          aoFechar={() => setDialogo(null)}
          aoMudar={(s) => {
            aoMudar();
            if (!s) carregar();
            else if (s.obrigacao) {
              ler.invalidar();
              setEstado({ tipo: 'pronto', o: s.obrigacao });
            } else aoFechar();
          }}
          aoAjustes={aoAjustes}
        />
      )}
    </>
  );
}
