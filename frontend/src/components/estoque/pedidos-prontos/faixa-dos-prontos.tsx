'use client';

import { faixaDosProntos, semDiaDeEntrega, type LinhaDoQueFalta, type ListaDosProntos } from '@/lib/compras-prontas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import type { Leitura } from '@/components/relatorios/leitura';

// A FAIXA DE CIMA de Estoque › Pedidos (protótipo `mockups/regem-compras-e-fornecedores.html`, "O que pedir"): os pedidos que esperam
// a pessoa, com a hora de cada um; sem nenhum, o que falta preencher ou "Nada a pedir hoje". A leitura dela falha sozinha: a lista de
// pedidos de sempre continua embaixo.

/** Os outros estão na lista, logo abaixo. */
const NA_FAIXA = 5;
export type OndePreencher = LinhaDoQueFalta['chave'];

export function FaixaDosProntos({ leitura, podeIr, aoIrPara, aoRefazer, refazendo }: {
  leitura: Leitura<ListaDosProntos>;
  /** A pessoa consegue preencher isto? Sem poder, a linha aparece sem o botão. */
  podeIr: (onde: OndePreencher) => boolean;
  aoIrPara: (onde: OndePreencher) => void;
  /** Ausente para quem não pode pedir. */
  aoRefazer?: () => void;
  refazendo: boolean;
}) {
  const { dados, erro, carregando, falhaAoAtualizar, semAcesso, recarregar } = leitura;
  if (semAcesso) return null;
  const deNovo = (
    <Button type="button" variant="outline" size="sm" className="mt-2 bg-card" onClick={recarregar} disabled={carregando}>
      {carregando ? 'Tentando…' : 'Tentar de novo'}
    </Button>
  );
  if (!dados)
    return erro ? (
      <Faixa tom="critico" alerta titulo="Não consegui carregar os pedidos prontos agora." texto={`Nada foi mandado, e os pedidos já feitos continuam na lista. ${erro}`}>
        {deNovo}
      </Faixa>
    ) : (
      <p role="status" className={`text-sm ${texto2}`}>Lendo os pedidos prontos…</p>
    );
  if (!dados.ligado) return null;

  const faixa = faixaDosProntos(dados);
  const semDia = semDiaDeEntrega(dados.falta);
  return (
    <>
      {falhaAoAtualizar && (
        <Faixa tom="aviso" alerta titulo="Não consegui atualizar os pedidos prontos." texto={`${falhaAoAtualizar} Aparecem os da última leitura.`}>
          {deNovo}
        </Faixa>
      )}
      {dados.conta?.falhou && (
        <Faixa tom="aviso" alerta titulo="A conta de agora não saiu." texto={dados.conta.em ? `Aparecem os pedidos da conta feita ${dados.conta.em}.` : 'Ainda não há pedido pronto.'}>
          {aoRefazer && (
            <Button type="button" variant="outline" size="sm" className="mt-2 bg-card" onClick={aoRefazer} disabled={refazendo}>
              {refazendo ? 'Refazendo…' : 'Refazer a conta agora'}
            </Button>
          )}
        </Faixa>
      )}
      {faixa?.tipo === 'nada' && <Faixa tom="ok" titulo={faixa.titulo} texto={faixa.texto} />}
      {faixa?.tipo === 'prontos' && (
        <Faixa tom="marca" titulo={faixa.titulo}>
          <ul className="mt-1 space-y-0.5">
            {faixa.linhas.slice(0, NA_FAIXA).map((l) => (
              <li key={l.id} className="break-words">
                <b>{l.nome}</b>: {l.texto}
              </li>
            ))}
            {faixa.linhas.length > NA_FAIXA && <li>E mais {faixa.linhas.length - NA_FAIXA} na lista.</li>}
          </ul>
        </Faixa>
      )}
      {faixa?.tipo === 'comeco' && (
        <Faixa tom="info" titulo={faixa.titulo} texto={faixa.texto}>
          <ul className="mt-2 divide-y divide-border">
            {faixa.linhas.map((l) => (
              <li key={l.chave} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0 flex-1 basis-48">
                  <b className="block break-words">{l.titulo}</b>
                  <span className={`block break-words text-xs ${texto2}`}>{l.onde}</span>
                </span>
                {podeIr(l.chave) && (
                  <Button type="button" variant="outline" size="sm" className="bg-card" aria-label={`Preencher: ${l.titulo}`} onClick={() => aoIrPara(l.chave)}>
                    Preencher
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Faixa>
      )}
      {semDia && (
        <p className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-sm ${texto2}`}>
          <span className="min-w-0 break-words">{semDia}</span>
          {podeIr('fornecedor') && (
            <Button type="button" variant="outline" size="sm" aria-label="Preencher o dia de entrega em Cadastros › Fornecedores" onClick={() => aoIrPara('fornecedor')}>
              Preencher
            </Button>
          )}
        </p>
      )}
    </>
  );
}
