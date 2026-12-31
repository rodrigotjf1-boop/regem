'use client';

import { useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiTaxasDoVale } from '@/lib/api-lucro';
import { diaBr, emPorcento, emReais, nomeDoMes } from '@/lib/conciliacao';
import { baixarCsv } from '@/lib/csv';
import {
  daOperadora, DENUNCIA, faltaODesfecho, mesInteiro, planilhaDaProva, podePerguntar, quantosDias, TOM_DA_PERGUNTA, topoDoVale, vendasDoVale,
  type Desfecho, type NormaDoVale, type ValeNaTela,
} from '@/lib/taxas-do-vale';
import { toast } from '@/lib/toast';
import { OEnvio } from '@/components/compras/envio/envio';
import { BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { LINK_DE_BOTAO, Valor } from '../pecas';
import { JaMandei } from './perguntar';

// A GAVETA DE UM VALE (protótipo `mockups/regem-lucro-do-prato-e-taxas.html`, LP-9): a conta do mês, o prazo, a prova em planilha, a mensagem à
// operadora e, se não resolver, onde a pessoa faz a denúncia. O Regem mostra o número dela ao lado do limite, e não diz que ela errou.

export const ID_DE_RECLAMAR = 'vale-reclamar';

export function GavetaDoVale({ vale: v, norma, mes, hoje, voltarPara, aoFechar, aoReclamar, aoMudar }: {
  vale: ValeNaTela;
  norma: NormaDoVale;
  mes: string;
  hoje: string;
  voltarPara: string;
  aoFechar: () => void;
  aoReclamar: () => void;
  aoMudar: () => void;
}) {
  const topo = topoDoVale(v, norma, hoje);
  const doMes = nomeDoMes(mes, hoje);
  const pode = podePerguntar(v);
  const vendas = vendasDoVale(v);
  return (
    <Gaveta
      titulo={v.operadora}
      aoFechar={aoFechar}
      fecharNoFundo
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoFechar}>
            Fechar
          </Button>
          {pode && (
            <Button type="button" id={ID_DE_RECLAMAR} className={BOTAO_DO_PE} onClick={aoReclamar}>
              Ver a reclamação
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4" data-vale={v.situacao}>
        <p className="break-words text-sm">{mesInteiro(mes, v.loja, hoje)}</p>
        <Faixa tom={topo.tom} titulo={topo.titulo}>
          {topo.texto}
        </Faixa>
        <Secao titulo={`A conta de ${doMes}`}>
          <Pares>
            <Par rotulo="Vendeu no vale">
              <Valor>{emReais(v.vendeuCentavos)}</Valor>
              {vendas && <Apoio>{vendas}</Apoio>}
            </Par>
            <Par rotulo="Cobrou">
              <Valor>{emReais(v.cobrouCentavos)}</Valor>
              {v.taxaCentesimos !== null && <Apoio>Taxa de {emPorcento(v.taxaCentesimos)}</Apoio>}
            </Par>
            {v.outras.map((o, i) => (
              <Par key={`${o.rotulo}-${i}`} rotulo={o.rotulo}>
                <Valor>{emReais(o.centavos)}</Valor>
                <Apoio>Já está no que ela cobrou</Apoio>
              </Par>
            ))}
            {v.podiaCentavos !== null && norma.limite && (
              <Par rotulo="O limite dá">
                <Valor>{emReais(v.podiaCentavos)}</Valor>
                <Apoio>{emPorcento(norma.limite.tetoCentesimos)}, sem outra cobrança</Apoio>
              </Par>
            )}
            {v.aMaisCentavos !== null && <Par rotulo="A mais">{v.aMaisCentavos > 0 ? <Valor forte>{emReais(v.aMaisCentavos)}</Valor> : 'Nada'}</Par>}
          </Pares>
        </Secao>
        <Secao titulo="O prazo">
          <Pares>
            <Par rotulo="Levou">
              {v.demora ? `${quantosDias(v.demora.dias)}, no mais demorado` : 'O relatório não diz o dia do pagamento'}
              {v.demora && (
                <Apoio>
                  Venda de {diaBr(v.demora.vendaEm, hoje)}, {v.demora.marcado ? 'pagamento marcado para' : 'paga em'} {diaBr(v.demora.pagoEm, hoje)}
                </Apoio>
              )}
            </Par>
            {norma.limite && <Par rotulo="O limite">{norma.limite.prazoDias} dias corridos</Par>}
          </Pares>
        </Secao>
        <Secao titulo="A prova">
          <Prova vale={v} mes={mes} />
        </Secao>
        <APergunta vale={v} aoMudar={aoMudar} pode={pode} />
        {(v.situacao === 'taxa' || v.situacao === 'prazo') && (
          <Secao titulo="Se não resolverem">
            <p className="break-words text-sm">{DENUNCIA.texto}</p>
            <p className={`break-words text-sm ${texto2}`}>{DENUNCIA.caminho}</p>
            <a href={DENUNCIA.url} target="_blank" rel="noopener noreferrer" className={LINK_DE_BOTAO}>
              Abrir o site do gov.br
            </a>
          </Secao>
        )}
      </div>
    </Gaveta>
  );
}

const Apoio = ({ children }: { children: React.ReactNode }) => <span className={`block break-words text-xs ${texto2}`}>{children}</span>;

function Prova({ vale: v, mes }: { vale: ValeNaTela; mes: string }) {
  const [baixando, setBaixando] = useState(false);
  const baixar = async () => {
    if (baixando) return;
    setBaixando(true);
    try {
      const p = await apiTaxasDoVale.prova(daOperadora(v, mes));
      const { nome, linhas } = planilhaDaProva(p);
      if (!linhas.length) toast.info('O relatório da operadora não trouxe as vendas deste mês.', 9_000);
      else {
        baixarCsv(nome, linhas);
        if (p.temMais) toast.info(`A planilha tem as primeiras ${linhas.length} linhas. O relatório traz mais.`, 9_000);
      }
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui montar a planilha agora. Tente de novo.'), 9_000);
    } finally {
      setBaixando(false);
    }
  };
  const vendas = vendasDoVale(v);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <div className="min-w-0 flex-1 basis-56">
        <b className="block break-words">{v.vendas === 1 ? 'A venda do mês' : vendas ? `As ${vendas}` : 'As vendas do mês'}</b>
        <span className={`block break-words ${texto2}`}>Dia, valor, taxa e o dia em que caiu. Sem dado de cliente.</span>
      </div>
      <Button type="button" variant="outline" size="sm" aria-label={`Baixar as vendas da ${v.operadora}`} disabled={baixando} onClick={() => void baixar()}>
        {baixando ? 'Baixando…' : 'Baixar'}
      </Button>
    </div>
  );
}

/** A mensagem que já saiu, ou que não saiu: o que se sabe dela, e o que a pessoa conta. */
function APergunta({ vale: { pergunta: p, operadora }, pode, aoMudar }: { vale: ValeNaTela; pode: boolean; aoMudar: () => void }) {
  const [fazendo, setFazendo] = useState('');
  const [erro, setErro] = useState('');
  const { id } = p;
  const dizer = async (qual: string, desfecho: Desfecho | null) => {
    if (!id || fazendo) return;
    setFazendo(qual);
    setErro('');
    try {
      const nova = await apiTaxasDoVale.desfecho(id, desfecho);
      toast.success(desfecho ? (nova.frase ?? 'Guardado.') : 'Desfeito.', 9_000);
      aoMudar();
    } catch (e) {
      setErro(handleApiError(e, 'Não consegui guardar agora. Tente de novo.'));
      // Outra pessoa já disse, ou a mensagem mudou de situação: a tela relê.
      if (e instanceof ApiError && e.status === 409) aoMudar();
    } finally {
      setFazendo('');
    }
  };
  const falta = faltaODesfecho(p);
  const disse = p.situacao === 'resolveu' || p.situacao === 'nao_resolveu';
  const temBotaoDeFora = pode && p.vista && !!id;
  if (p.situacao === 'aberta' && !temBotaoDeFora && !p.envio) return null;
  // O envio já diz a frase dele: repetir em cima seria dizer duas vezes.
  const soDoEnvio = !!p.envio && !p.porFora && p.envio.frase === p.frase;
  return (
    <Secao titulo={`A mensagem à ${operadora}`}>
      {p.frase && !soDoEnvio && <Faixa tom={TOM_DA_PERGUNTA[p.situacao]}>{p.frase}</Faixa>}
      {erro && (
        <Faixa tom="critico" aoVivo>
          {erro}
        </Faixa>
      )}
      {p.envio && id && (
        <OEnvio
          key={p.envio.id}
          e={p.envio}
          manda
          marca={false}
          ela
          aoMudar={aoMudar}
          resolver={async (envioId, recebeu) => {
            const nova = await apiTaxasDoVale.resolver(id, envioId, recebeu);
            return { envios: nova.envio ? [nova.envio] : [], avisos: [] };
          }}
        />
      )}
      {(falta || disse || temBotaoDeFora) && (
        <div className="flex flex-wrap gap-2">
          {falta && (
            <>
              <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={!!fazendo} onClick={() => void dizer('sim', 'resolveu')}>
                {fazendo === 'sim' ? 'Guardando…' : 'Resolveu'}
              </Button>
              <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={!!fazendo} onClick={() => void dizer('nao', 'nao_resolveu')}>
                {fazendo === 'nao' ? 'Guardando…' : 'Não resolveu'}
              </Button>
            </>
          )}
          {disse && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={!!fazendo} onClick={() => void dizer('desfazer', null)}>
              {fazendo === 'desfazer' ? 'Desfazendo…' : 'Desfazer'}
            </Button>
          )}
          {temBotaoDeFora && <JaMandei id={id} aoGuardar={aoMudar} />}
        </div>
      )}
    </Secao>
  );
}
