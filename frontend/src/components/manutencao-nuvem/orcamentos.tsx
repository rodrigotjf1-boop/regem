'use client';

import { useId, useState } from 'react';
import { OQueEscreveu } from '@/components/compras/envio/envio';
import { Quadro } from '@/components/cozinha/pecas';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Faixa, Marca, Par, Pares } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Selo, texto2 } from '@/components/ui/lista';
import { apiManutencaoNuvem as api } from '@/lib/api-manutencao-nuvem';
import { TOM_NA_TELA } from '@/lib/manutencao';
import { corpoDaResposta, daEmpresa, faltaNaResposta, type EmpresaNaTela, type TelaDoOrcamento } from '@/lib/manutencao-nuvem';
import { MandarOrcamento } from './mandar-orcamento';
import { Campo, ParaCopiar, useEnvio, type AoAbrir } from './pecas';

// OS ORÇAMENTOS LADO A LADO (MT-6; protótipo `mockups/regem-manutencao-preventiva.html`, a gaveta do duto): quem respondeu, o preço, o dia em que
// pode vir e o que inclui. O Regem mostra e anota a escolha; quem escolhe e fecha com a empresa é a pessoa. O que a empresa escreveu é só para
// ler, com o que olhar antes de acreditar. Serve à gaveta do serviço da agenda e à do próprio orçamento.

export type QuadroDoOrcamento =
  | { que: 'mandar'; d: TelaDoOrcamento; empresas: EmpresaNaTela[] }
  | { que: 'resposta' | 'escolher'; d: TelaDoOrcamento; e: EmpresaNaTela }
  | { que: 'encerrar' | 'texto'; d: TelaDoOrcamento };
type AoAbrirQuadro = (q: QuadroDoOrcamento) => void;

export function Orcamentos({ d, abrir, aoAbrir, aoMudar }: { d: TelaDoOrcamento; abrir: AoAbrirQuadro; aoAbrir: AoAbrir; aoMudar: () => void }) {
  const faltaMandar = d.empresas.filter((e) => e.pode.mandar);
  const porFora = d.empresas.some((e) => e.situacao === 'por_fora');
  return (
    <div className="space-y-3">
      <p className="break-words text-sm">
        <b>{d.resumo}.</b> {d.precisa}. {d.pedido}.
      </p>
      {d.fim && <p className="break-words text-sm font-semibold">{d.fim}</p>}
      <ul className="divide-y divide-border">
        {d.empresas.map((e) => (
          <Empresa key={e.id} d={d} e={e} abrir={abrir} aoMudar={aoMudar} />
        ))}
      </ul>
      <p className={`break-words text-sm ${texto2}`}>{d.dica}</p>
      {d.aberto && d.pode.porque && <p className="break-words text-sm">{d.pode.porque}</p>}
      {d.aberto && porFora && d.texto && d.compras.porque && <p className="break-words text-sm">{d.compras.porque}</p>}
      <div className="flex flex-wrap gap-2">
        {faltaMandar.length > 1 && (
          <Button type="button" className={BOTAO_DO_PE} onClick={() => abrir({ que: 'mandar', d, empresas: faltaMandar.slice(0, d.quantas) })}>
            Mandar para {faltaMandar.length > d.quantas ? `as primeiras ${d.quantas}` : `as ${faltaMandar.length} que faltam`}
          </Button>
        )}
        {d.texto && d.aberto && (
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => abrir({ que: 'texto', d })}>
            Ver o texto do pedido
          </Button>
        )}
        {d.pode.pedirMais && (
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => aoAbrir({ que: 'pedir-orcamento', de: d.de.que, id: d.de.id, nome: d.de.nome })}>
            Pedir a mais empresas
          </Button>
        )}
        {d.pode.encerrar && (
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => abrir({ que: 'encerrar', d })}>
            Encerrar
          </Button>
        )}
      </div>
    </div>
  );
}

function Empresa({ d, e, abrir, aoMudar }: { d: TelaDoOrcamento; e: EmpresaNaTela; abrir: AoAbrirQuadro; aoMudar: () => void }) {
  // Os botões daqui somem com a resposta: a gaveta leva o foco ao alto dela.
  const { enviando, erro, mandar } = useEnvio({ aoMudar, aoFechar: () => undefined });
  const temBotao = e.pode.escolher || e.pode.desfazerEscolha || e.pode.anotar || e.pode.mandar || e.pode.resolver;
  const resolver = (recebeu: boolean) =>
    void mandar(async () => {
      await api.resolverEnvio(d.id, { envioId: e.envio!.id, recebeu });
      return { texto: recebeu ? 'Anotado: ela recebeu.' : 'Anotado: não chegou. Dá para mandar de novo.' };
    });
  return (
    <li className="space-y-2 py-3 text-sm" data-empresa={e.situacao}>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <span className="min-w-0 flex-1 basis-60">
          <b className="block break-words">{e.nome}</b>
          <span className="block break-words">{e.linha}</span>
          {e.anotado && <span className={`block break-words text-xs ${texto2}`}>{e.anotado}</span>}
        </span>
        <span className="flex flex-wrap items-center gap-2">
          {e.preco && <b className="whitespace-nowrap font-mono">{e.preco}</b>}
          <Selo tom={TOM_NA_TELA[e.tom]}>{e.selo}</Selo>
        </span>
      </div>
      {e.envio && <OQueEscreveu escritas={e.envio.respostas} />}
      {e.sugestao && !e.preco && <p className="break-words font-semibold">{e.sugestao.texto}</p>}
      {temBotao && (
        <div className="flex flex-wrap gap-2">
          {e.pode.escolher && (
            <Button type="button" size="sm" variant="outline" disabled={enviando} aria-label={`Escolher: ${e.nome}`} onClick={() => abrir({ que: 'escolher', d, e })}>
              Escolher
            </Button>
          )}
          {e.pode.desfazerEscolha && (
            <Button type="button" size="sm" variant="outline" disabled={enviando} aria-label={`Desfazer a escolha: ${e.nome}`} onClick={() => void mandar(() => api.escolher(d.id, { versao: d.versao, empresaId: null }))}>
              Desfazer a escolha
            </Button>
          )}
          {e.pode.resolver && (
            <>
              <Button type="button" size="sm" variant="outline" disabled={enviando} aria-label={`Ela recebeu: ${e.nome}`} onClick={() => resolver(true)}>
                Ela recebeu
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={enviando} aria-label={`Não chegou: ${e.nome}`} onClick={() => resolver(false)}>
                Não chegou
              </Button>
            </>
          )}
          {e.pode.mandar && (
            <Button type="button" size="sm" variant="outline" disabled={enviando} aria-label={`Mandar a mensagem: ${e.nome}`} onClick={() => abrir({ que: 'mandar', d, empresas: [e] })}>
              Mandar a mensagem
            </Button>
          )}
          {e.pode.anotar && (
            <Button type="button" size="sm" variant="outline" disabled={enviando} aria-label={`${e.anotado ? 'Corrigir' : 'Anotar'} a resposta: ${e.nome}`} onClick={() => abrir({ que: 'resposta', d, e })}>
              {e.anotado ? 'Corrigir a resposta' : 'Anotar a resposta'}
            </Button>
          )}
        </div>
      )}
      {erro && (
        <Faixa tom="critico" aoVivo>
          {erro}
        </Faixa>
      )}
      {e.envio && (
        <details className="rounded-md border border-border bg-card p-3">
          <summary className="min-h-6 cursor-pointer font-semibold">Ver a mensagem que saiu {e.envio.quando}</summary>
          <p className={`mt-2 break-words text-xs ${texto2}`}>
            Para {e.envio.para}. {e.envio.onde}
          </p>
          <p className="mt-2 whitespace-pre-wrap break-words">{e.envio.texto}</p>
        </details>
      )}
    </li>
  );
}

// ───────────────────────────────────────────── os diálogos ─────────────────────────────

interface DoQuadro {
  d: TelaDoOrcamento;
  aoMudar: () => void;
  aoFechar: () => void;
}

export function QuadrosDoOrcamento({ quadro, aoMudar, aoFechar }: { quadro: QuadroDoOrcamento | null; aoMudar: () => void; aoFechar: () => void }) {
  if (!quadro) return null;
  const comum = { d: quadro.d, aoMudar, aoFechar };
  switch (quadro.que) {
    case 'mandar':
      return <MandarOrcamento {...comum} empresas={quadro.empresas} />;
    case 'resposta':
      return <DialogoDaResposta {...comum} e={quadro.e} />;
    case 'escolher':
      return <DialogoEscolher {...comum} e={quadro.e} />;
    case 'texto':
      return <DialogoDoTexto {...comum} />;
    default:
      return <DialogoEncerrar {...comum} />;
  }
}

function DialogoDaResposta({ d, e, aoMudar, aoFechar }: DoQuadro & { e: EmpresaNaTela }) {
  const [naoFaz, doPreco, doDia, doQue] = [useId(), useId(), useId(), useId()];
  const [campos, setCampos] = useState(() => daEmpresa(e));
  const { enviando, erro, setErro, mandar } = useEnvio({ aoMudar, aoFechar });
  const mudar = (mais: Partial<typeof campos>) => setCampos((antes) => ({ ...antes, ...mais }));
  const guardar = () => {
    const falta = faltaNaResposta(campos);
    if (falta) return setErro(falta);
    void mandar(() => api.anotarResposta(d.id, corpoDaResposta(d.versao, e.id, campos)));
  };
  return (
    <Quadro titulo={`O que ${e.nome} respondeu?`} botao="Guardar" enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={guardar}>
      {e.sugestao && !e.anotado && <Faixa tom="info">{e.sugestao.texto}</Faixa>}
      {e.envio && <OQueEscreveu escritas={e.envio.respostas} />}
      {!campos.naoFaz && (
        <>
          <Campo id={doDia} rotulo="Dia em que pode vir (opcional)">
            <Input id={doDia} data-foco-inicial type="date" min={d.hoje} className="max-w-52" value={campos.vemEm} onChange={(x) => mudar({ vemEm: x.target.value })} />
          </Campo>
          <Campo id={doPreco} rotulo="Preço" dica={e.preco && e.precoCentavos === undefined ? 'O preço anotado antes ficou com o presidente. Para corrigir, escreva o preço de novo.' : 'Se ela não cobra, escreva zero.'}>
            <InputMoeda id={doPreco} className="max-w-52" value={campos.reais} onChange={(reais) => mudar({ reais })} />
          </Campo>
          <Campo id={doQue} rotulo="O que inclui (opcional)">
            <textarea id={doQue} rows={2} maxLength={300} className={AREA_DE_TEXTO} value={campos.inclui} placeholder="Exemplo: com laudo e 90 dias de garantia" onChange={(x) => mudar({ inclui: x.target.value })} />
          </Campo>
        </>
      )}
      <Marca id={naoFaz} marcada={campos.naoFaz} aoMudar={(v) => mudar({ naoFaz: v })}>
        Ela disse que não faz este serviço
      </Marca>
      {e.anotado && (
        <Button
          type="button"
          variant="outline"
          className={BOTAO_DO_PE}
          disabled={enviando}
          onClick={() => void mandar(() => api.anotarResposta(d.id, corpoDaResposta(d.versao, e.id, { reais: '', vemEm: '', inclui: '', naoFaz: false })))}
        >
          Apagar o que foi anotado
        </Button>
      )}
    </Quadro>
  );
}

function DialogoEscolher({ d, e, aoMudar, aoFechar }: DoQuadro & { e: EmpresaNaTela }) {
  const { enviando, erro, mandar } = useEnvio({ aoMudar, aoFechar });
  return (
    <Quadro titulo={`Escolher ${e.nome}?`} botao="Escolher" enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={() => void mandar(() => api.escolher(d.id, { versao: d.versao, empresaId: e.id }))}>
      <Pares>
        <Par rotulo="Serviço">
          {d.oQue}
          <span className={`block break-words text-xs ${texto2}`}>{d.de.nome}</span>
        </Par>
        <Par rotulo="Preço">
          <b className="whitespace-nowrap font-mono">{e.preco}</b>
        </Par>
        <Par rotulo="O que ela disse">{e.linha}</Par>
        <Par rotulo="Prazo">{d.precisa}</Par>
      </Pares>
      <p className="break-words">
        {e.vemEm ? 'Anoto a escolha e aviso na véspera.' : 'Anoto a escolha. Ela não disse o dia: quando souber, corrija a resposta dela, e eu aviso na véspera.'} Quem fecha com a empresa é você.
      </p>
    </Quadro>
  );
}

function DialogoDoTexto({ d, aoFechar }: DoQuadro) {
  return (
    <Quadro titulo="O texto do pedido" botao="Pronto" enviando={false} erro="" aoFechar={aoFechar} aoEnviar={aoFechar}>
      <ParaCopiar rotulo="A mensagem" texto={d.texto ?? ''} dica={d.compras.porque ?? 'Para falar com a empresa por fora do Regem. Quando ela responder, anote o preço e o dia aqui.'} />
    </Quadro>
  );
}

function DialogoEncerrar({ d, aoMudar, aoFechar }: DoQuadro) {
  const { enviando, erro, mandar } = useEnvio({ aoMudar, aoFechar });
  return (
    <Quadro titulo="Encerrar este orçamento?" botao="Encerrar" enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={() => void mandar(() => api.encerrar(d.id, { versao: d.versao }))}>
      <p className="break-words">
        <b>{d.oQue}</b>. {d.de.nome}.
      </p>
      <p className="break-words">Eu paro de esperar resposta e de avisar. O que as empresas responderam continua guardado.</p>
    </Quadro>
  );
}
