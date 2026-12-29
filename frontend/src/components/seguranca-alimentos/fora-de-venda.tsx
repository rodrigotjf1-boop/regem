'use client';

import { useId, useState } from 'react';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import { apiEquipe, apiForaDeVenda } from '@/lib/api-seguranca-alimentos';
import type { ItemForaDeVenda } from '@/lib/seguranca-alimentos';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { BotaoDaLinha, CorpoDaGaveta, DeQuem, Dica, Linha, LINHAS, tratarOQueMudou, useGaveta } from './pecas';

// FORA DE VENDA, em Cadastros › Cardápio (mig 637): o prato tirado por um caso de atendimento ou por um aviso da Anvisa só volta aqui, com o
// PIN. A faixa sai da própria lista de produtos: sem nenhum tirado, a tela não lê nada a mais. Vale com a peça desligada também, porque um
// prato tirado antes não pode ficar preso. No servidor da loja não há PIN: a faixa diz onde se volta a vender.

const CORPO = 'fora-de-venda';
const FAIXA = `${CORPO}-faixa`;
type Lido = Awaited<ReturnType<typeof apiForaDeVenda.lista>>;

/** `nomes`: os produtos que a lista da tela marcou como fora de venda. `aoVoltar`: a lista de produtos lê de novo. */
export function ForaDeVendaNoCardapio({ nomes, aoVoltar }: { nomes: readonly string[]; aoVoltar: () => void }) {
  const [aberta, setAberta] = useState(false);
  const [abriu, setAbriu] = useState(false);
  // Aberta, a gaveta fica mesmo depois do último voltar: é nela que está o recado do que aconteceu. Fechada, o lugar da faixa fica para o
  // cursor, que não volta ao começo da página.
  if (!nomes.length && !abriu) return null;
  const mais = nomes.length - 3;
  return (
    <div id={FAIXA} tabIndex={-1} className={nomes.length ? 'mb-3 focus:outline-none' : 'focus:outline-none'} data-faixa-fora-de-venda>
      {!nomes.length && <p className="sr-only">Nenhum produto fora de venda.</p>}
      {nomes.length > 0 && (
        <Faixa tom="critico" titulo={nomes.length === 1 ? '1 produto fora de venda' : `${nomes.length} produtos fora de venda`}>
          <span className="block">
            {`${nomes.slice(0, 3).join(', ')}${mais > 0 ? ` e mais ${mais}` : ''}. `}
            {NO_SERVIDOR_DA_LOJA ? 'Para voltar a vender, abra o Regem na nuvem (app.dmsregem.com), menu Cadastros › Cardápio.' : 'Só volta a vender com o PIN.'}
          </span>
          {!NO_SERVIDOR_DA_LOJA && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="mt-2 h-auto min-h-10 whitespace-normal"
              onClick={() => {
                setAbriu(true);
                setAberta(true);
              }}
            >
              Ver e voltar a vender
            </Button>
          )}
        </Faixa>
      )}
      {aberta && <GavetaForaDeVenda aoFechar={() => setAberta(false)} aoVoltar={aoVoltar} />}
    </div>
  );
}

function GavetaForaDeVenda({ aoFechar, aoVoltar }: { aoFechar: () => void; aoVoltar: () => void }) {
  const { estado, carregar } = useGaveta<Lido>(apiForaDeVenda.lista, 'Não consegui ler os produtos fora de venda agora.');
  const [voltando, setVoltando] = useState<ItemForaDeVenda | null>(null);
  const [feito, setFeito] = useState('');
  return (
    <Gaveta titulo="Fora de venda" aoFechar={aoFechar} voltarPara={FAIXA}>
      <div id={CORPO} className="space-y-4 focus:outline-none" tabIndex={-1} data-fora-de-venda>
        {feito && (
          <Faixa tom="ok" aoVivo>
            {feito}
          </Faixa>
        )}
        <CorpoDaGaveta estado={estado} lendo="Lendo os produtos fora de venda" tentar={carregar}>
          {(r) => (
            <>
              {r.itens.length ? (
                <ul className={LINHAS}>
                  {r.itens.map((i) => (
                    <Linha key={i.produto.id} titulo={i.produto.nome} detalhe={<ComoSaiu i={i} />}>
                      {r.podeVoltar && (
                        <BotaoDaLinha
                          rotulo="Voltar a vender"
                          de={i.produto.nome}
                          aoClicar={() => {
                            setFeito('');
                            setVoltando(i);
                          }}
                        />
                      )}
                    </Linha>
                  ))}
                </ul>
              ) : (
                <p className="break-words text-sm">Nenhum produto fora de venda agora.</p>
              )}
              {r.itens.length > 0 && !r.podeVoltar && <Dica>O seu perfil só vê. Quem volta a vender é o gerente da loja ou o presidente.</Dica>}
            </>
          )}
        </CorpoDaGaveta>
      </div>
      {voltando && (
        <Voltar
          i={voltando}
          aoFechar={() => setVoltando(null)}
          aoMudar={carregar}
          aoGravar={(frase) => {
            setVoltando(null);
            setFeito(frase);
            carregar();
            aoVoltar();
          }}
        />
      )}
    </Gaveta>
  );
}

const comoSaiuNaLoja = (l: ItemForaDeVenda['lojas'][number]): string =>
  [l.nome, l.desde && `desde ${l.desde}`, l.quem && `tirado por ${l.quem}`, l.porQue].filter(Boolean).join(' · ');

function ComoSaiu({ i }: { i: ItemForaDeVenda }) {
  return (
    <>
      {i.lojas.map((l) => (
        <span key={l.id ?? 'empresa'} className="block break-words">
          {comoSaiuNaLoja(l)}
        </span>
      ))}
      {i.combos.length > 0 && <span className="block break-words">{`Voltam junto: ${i.combos.join(', ')}.`}</span>}
    </>
  );
}

function Voltar({ i, aoFechar, aoMudar, aoGravar }: { i: ItemForaDeVenda; aoFechar: () => void; aoMudar: () => void; aoGravar: (frase: string) => void }) {
  const id = useId();
  const pin = usePin(apiEquipe.pin);
  const envio = useEnvio(pin);
  const comId = i.lojas.flatMap((l) => (l.id ? [{ id: l.id, nome: l.nome ?? '' }] : []));
  // Numa loja só não há o que escolher; em várias, cada uma é marcada por quem volta.
  const [marcadas, setMarcadas] = useState<string[]>(comId.length === 1 ? [comId[0].id] : []);
  const pronto = pin.completo && (comId.length === 0 || marcadas.length > 0);
  const enviar = () => {
    if (!pronto) return;
    const oQue = { lojaIds: marcadas, visto: i.visto };
    void envio.mandar(
      oQue,
      () => apiForaDeVenda.voltar(i.produto.id, { ...oQue, pin: pin.pin }),
      (r) => aoGravar(r.frase),
      (e) => tratarOQueMudou(e, { trocar: aoMudar, reler: aoMudar, aoFechar }),
    );
  };
  return (
    <QuadroDoEnvio titulo="Voltar a vender" confirmar="Voltar a vender" pronto={pronto} voltarPara={CORPO} envio={envio} p={pin} aoFechar={aoFechar} aoEnviar={enviar}>
      <div className="space-y-2 focus:outline-none" tabIndex={-1} data-foco-inicial>
        <DeQuem nome={i.produto.nome} />
        <p className="break-words">Volta a aparecer nos canais em que estava à venda.</p>
        <Dica>
          <ComoSaiu i={i} />
        </Dica>
      </div>
      {comId.length > 1 && (
        <fieldset>
          <legend className="text-sm font-semibold">Em que lojas volta</legend>
          {comId.map((l) => (
            <label key={l.id} className="flex min-h-10 cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                className="h-4 w-4 flex-none accent-primary"
                checked={marcadas.includes(l.id)}
                onChange={(e) => setMarcadas((m) => (e.target.checked ? [...m, l.id] : m.filter((x) => x !== l.id)))}
              />
              <span className="min-w-0 break-words">{l.nome}</span>
            </label>
          ))}
        </fieldset>
      )}
      <BlocoDoPin p={pin} id={`${id}-pin`} oQue="Voltar a vender" aoConfirmar={enviar} />
    </QuadroDoEnvio>
  );
}
