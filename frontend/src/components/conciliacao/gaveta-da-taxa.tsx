'use client';

import { useState } from 'react';
import Link from 'next/link';
import { handleApiError } from '@/lib/api';
import { apiConciliacao } from '@/lib/api-conciliacao';
import {
  A_QUEM,
  CANAL_DA_FORMA,
  comMaiuscula,
  conferidas,
  diaBr,
  diaInteiro,
  emReais,
  enderecoDoBanco,
  mesAnterior,
  mesDasTaxas,
  nomeDoMes,
  TOM_DA_FAIXA,
  TOM_DA_TAXA,
  type ItemDaTaxa,
  type RecebivelAberto,
  type TaxasDoMes,
} from '@/lib/conciliacao';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { Button, buttonVariants } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { DialogoDoRecebivelAberto } from './dialogos-do-recebivel';

// A GAVETA DA TAXA ("Abrir" em Taxas do mês; protótipo `mockups/regem-conciliacao.html`): o combinado, o cobrado no mês e o mês de antes.
// O combinado do iFood e o da 99 mudam em Taxas e margem, onde a calculadora de preço já usa; os outros, daqui, com o PIN.

const ONDE_MUDA = {
  aqui: 'Aqui, com o PIN de aprovação',
  taxas_e_margem: 'Delivery › Gestão do catálogo › Taxas e margem, loja por loja',
};
const PERGUNTA_CABE: readonly ItemDaTaxa['situacao'][] = ['acima', 'prazo'];

export function GavetaDaTaxa({ t, item, aoFechar, aoMudarOCombinado }: { t: TaxasDoMes; item: ItemDaTaxa; aoFechar: () => void; aoMudarOCombinado: () => void }) {
  const [ocupado, setOcupado] = useState(false);
  const [pergunta, setPergunta] = useState<RecebivelAberto | null>(null);
  const mes = nomeDoMes(t.mes, t.hoje);
  const { combinado, cobrado, proximo } = item;
  const contrato = combinado?.contratoId;

  const comEspera = async (fazer: () => Promise<void>, falha: string) => {
    if (ocupado) return;
    setOcupado(true);
    try {
      await fazer();
    } catch (e) {
      toast.error(handleApiError(e, falha), 9000);
    } finally {
      setOcupado(false);
    }
  };
  const baixar = (id: string) =>
    comEspera(async () => {
      const { blob, nome } = await apiConciliacao.contrato(id);
      baixarAnexo(blob, nome);
    }, 'Não consegui baixar o contrato agora. Tente de novo.');
  // O texto e a prova são do recebível que explica a diferença: quem monta é o servidor.
  const abrirOTexto = (recebivel: string) =>
    comEspera(async () => {
      const r = await apiConciliacao.recebivel(t.mes, recebivel);
      if (r.pergunta) setPergunta(r);
      else toast.info('Não há o que perguntar agora. Veja o recebível na conciliação.', 9000);
    }, 'Não consegui montar o texto agora. Tente de novo.');

  const podeInformar = t.podeMudar && t.situacao === 'aberto' && item.ondeMuda === 'aqui';
  const botaoDoTexto = PERGUNTA_CABE.includes(item.situacao) && item.recebivel ? A_QUEM[CANAL_DA_FORMA[item.forma]]?.botao : undefined;
  return (
    <>
      <Gaveta
        titulo={`${item.nome} · ${item.loja}`}
        aoFechar={aoFechar}
        fecharNoFundo
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            {podeInformar && (
              <Button type="button" variant={combinado ? 'outline' : 'default'} className={BOTAO_DO_PE} onClick={aoMudarOCombinado}>
                {combinado ? 'Mudar o combinado' : 'Informar o combinado'}
              </Button>
            )}
            {t.podeMudar && item.ondeMuda === 'taxas_e_margem' && (
              <Link href="/catalogo" className={cn(buttonVariants({ variant: 'outline' }), BOTAO_DO_PE)}>
                Abrir a Gestão do catálogo
              </Link>
            )}
            {botaoDoTexto && (
              <Button type="button" className={BOTAO_DO_PE} disabled={ocupado} onClick={() => void abrirOTexto(item.recebivel!)}>
                {botaoDoTexto}
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-4" data-taxa={item.situacao}>
          <div className="space-y-2">
            <p className="break-words text-sm">{item.quemCobra}</p>
            <Selo tom={TOM_DA_TAXA[item.situacao]} quebrar>
              {item.situacaoRotulo}
            </Selo>
          </div>
          {item.faixa ? (
            <Faixa tom={TOM_DA_FAIXA[item.faixa.tom]} titulo={item.faixa.titulo}>
              {item.faixa.texto}
            </Faixa>
          ) : (
            <Faixa tom={TOM_DA_TAXA[item.situacao]} titulo={item.situacaoRotulo}>
              {mesDasTaxas(t)}.
            </Faixa>
          )}
          {t.situacao === 'fechado' && (
            <Faixa tom="info">
              O mês de {mes} está fechado: esta taxa é a que foi guardada.{t.podeMudar && item.ondeMuda === 'aqui' ? ' Para mudar o combinado, abra um mês em aberto.' : ''}
            </Faixa>
          )}
          {!t.veValores ? (
            <Secao titulo="Quem cuida">
              <p className="text-sm">O presidente cuida do combinado. Sem &quot;Ver valores em R$&quot;, o servidor não manda a taxa nem os valores.</p>
            </Secao>
          ) : (
            <>
              <Secao titulo="O combinado">
                <Pares>
                  <Par rotulo="Quem cobra">{item.quemCobra}</Par>
                  <Par rotulo="Taxa">{combinado?.taxa ?? '—'}</Par>
                  <Par rotulo="Prazo">{combinado?.prazo ?? '—'}</Par>
                  <Par rotulo="Vale desde">{combinado?.desde ? diaInteiro(combinado.desde) : '—'}</Par>
                  {proximo && (
                    <Par rotulo="Já salvo para depois">
                      {proximo.taxa}, {proximo.prazo}, a partir de {diaBr(proximo.desde, t.hoje)}
                    </Par>
                  )}
                  {t.podeMudar && item.ondeMuda === 'aqui' && (
                    <Par rotulo="Contrato">
                      {contrato ? (
                        <Button type="button" variant="outline" size="sm" className="h-auto min-h-9 whitespace-normal" disabled={ocupado} onClick={() => void baixar(contrato)}>
                          Baixar o PDF guardado
                        </Button>
                      ) : (
                        'Nenhum guardado (é opcional)'
                      )}
                    </Par>
                  )}
                  <Par rotulo="Onde muda">{item.ondeMuda ? ONDE_MUDA[item.ondeMuda] : 'Em nenhum lugar: a venda foi lançada só como cartão, sem dizer crédito ou débito.'}</Par>
                </Pares>
              </Secao>
              <Secao titulo={`O cobrado em ${mes}`}>
                <Pares>
                  <Par rotulo="Taxa">{cobrado?.taxa ?? 'Falta o dado'}</Par>
                  <Par rotulo="Prazo">{cobrado?.prazo ?? '—'}</Par>
                  <Par rotulo="De onde vem">{cobrado ? comMaiuscula(cobrado.deOnde) : '—'}</Par>
                  <Par rotulo="Vendas">
                    {emReais(item.baseCentavos ?? 0)}
                    {!conferidas(item) && <span className={texto2}> (não conferidas)</span>}
                  </Par>
                  <Par rotulo="A mais">{item.aMaisCentavos ? emReais(item.aMaisCentavos) : '—'}</Par>
                  {item.recebivel && (
                    <Par rotulo="Na conciliação">
                      <Link href={enderecoDoBanco('conciliacao', { mes: t.mes, recebivel: item.recebivel })} className="font-semibold underline">
                        Ver o recebível
                      </Link>
                    </Par>
                  )}
                </Pares>
              </Secao>
            </>
          )}
          <OsMesesDaTaxa t={t} item={item} />
        </div>
      </Gaveta>
      {pergunta && (
        <DialogoDoRecebivelAberto qual={{ tipo: 'perguntar' }} r={pergunta} aoFechar={() => setPergunta(null)} aoFeito={() => setPergunta(null)} aoReler={() => setPergunta(null)} />
      )}
    </>
  );
}

/** O mês de antes, para ver se a taxa já vinha assim. */
function OsMesesDaTaxa({ t, item }: { t: TaxasDoMes; item: ItemDaTaxa }) {
  const antes = mesAnterior(t.mes);
  const { l, carregar } = useLeitura(() => apiConciliacao.taxas({ mes: antes, loja: t.podeMudar ? item.unidadeId : '' }), 0, 'Não consegui ler o mês de antes agora.');
  const la = l.tipo === 'ok' ? (l.v.itens.find((x) => x.chave === item.chave) ?? null) : null;
  return (
    <Secao titulo="Os meses">
      {l.tipo === 'erro' ? (
        <Falhou msg={l.msg} tentar={carregar} />
      ) : (
        <Pares>
          <Par rotulo={comMaiuscula(nomeDoMes(antes, t.hoje))}>
            {l.tipo === 'lendo' ? 'Lendo…' : la ? [la.situacaoRotulo, la.cobrado?.taxa && `cobrado ${la.cobrado.taxa}`].filter(Boolean).join(', ') : 'Nenhuma venda nesta forma'}
          </Par>
          <Par rotulo={mesDasTaxas(t)}>{[item.situacaoRotulo, item.cobrado?.taxa && `cobrado ${item.cobrado.taxa}`].filter(Boolean).join(', ')}</Par>
        </Pares>
      )}
    </Secao>
  );
}
