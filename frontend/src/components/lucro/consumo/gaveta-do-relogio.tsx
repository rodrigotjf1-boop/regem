'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { handleApiError } from '@/lib/api';
import { apiConsumo } from '@/lib/api-lucro';
import { limparNumero, linhaDaFoto, litros, resumoDoRelogio, type FotoLida, type RelogioNaTela } from '@/lib/contas-de-consumo';
import { toast } from '@/lib/toast';
import { BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { CampoDaFoto, useFoto } from '@/components/manutencao/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { LINK_DE_BOTAO } from '../pecas';

// O RELÓGIO DA ÁGUA (protótipo `mockups/regem-lucro-do-prato-e-taxas.html`, LP-12): duas fotos, uma ao fechar e outra ao abrir. O Regem lê o
// número da foto e a pessoa confere antes de gravar: a foto não fica guardada, e quem não consegue tirar escreve. O gerente manda as fotos da
// loja dele; quem pede, desiste do pedido e diz que resolveu é o presidente.

export function GavetaDoRelogio({ r, unidadeId, loja, presidente, voltarPara, aoFechar, aoMandar, aoReler }: {
  /** Nulo: esta loja ainda não mediu nenhuma noite. */
  r: RelogioNaTela | null;
  unidadeId: string;
  loja: string;
  presidente: boolean;
  voltarPara: string;
  aoFechar: () => void;
  /** O pedido como ficou, para a tela mostrar antes de ler de novo. Nulo: ele não existe mais. */
  aoMandar: (r: RelogioNaTela | null) => void;
  aoReler: () => void;
}) {
  const [indo, setIndo] = useState(false);
  const [erro, setErro] = useState('');
  const aberto = !!r && r.passo !== 'feito';
  const topo = r && resumoDoRelogio(r);

  const mandar = async <T,>(chamada: () => Promise<T>, falha: string, feito: (v: T) => void) => {
    if (indo) return;
    setIndo(true);
    setErro('');
    try {
      feito(await chamada());
    } catch (e) {
      setErro(handleApiError(e, falha));
      aoReler();
    } finally {
      setIndo(false);
    }
  };
  const pedir = () =>
    mandar(() => apiConsumo.pedirFotos(unidadeId), 'Não consegui pedir as fotos agora.', (novo) => {
      toast.success(novo.repetido ? 'Já havia um pedido aberto nesta loja.' : 'Pedido feito. O gerente vê aqui e em Contas de consumo.');
      aoMandar(novo);
    });

  return (
    <Gaveta
      titulo="O relógio da água"
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoFechar}>
            Fechar
          </Button>
          {presidente && !aberto && (
            <Button type="button" variant={r?.agua?.oQue === 'correu' && !r.resolvidoEm ? 'outline' : 'default'} className={BOTAO_DO_PE} disabled={indo} onClick={() => void pedir()}>
              {r ? 'Medir outra noite' : 'Pedir as duas fotos'}
            </Button>
          )}
          {presidente && r?.agua?.oQue === 'correu' && !r.resolvidoEm && (
            <Button
              type="button"
              className={BOTAO_DO_PE}
              disabled={indo}
              onClick={() =>
                void mandar(() => apiConsumo.resolver(r.id, r.versao), 'Não consegui guardar agora.', (novo) => {
                  toast.success('Guardado.');
                  aoMandar(novo);
                })
              }
            >
              Já resolvi
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4" data-relogio={r?.passo ?? 'nenhum'}>
        <p className="break-words text-sm">{loja}</p>
        {erro && (
          <Faixa tom="critico" aoVivo>
            {erro}
          </Faixa>
        )}
        {topo ? (
          <Faixa tom={topo.tom} titulo={topo.titulo}>
            {topo.texto}
          </Faixa>
        ) : (
          <Faixa tom="info" titulo="Nenhuma noite medida ainda">
            Uma foto do relógio ao fechar e outra ao abrir mostram se correu água com a loja vazia.
          </Faixa>
        )}
        {r && aberto && (
          <Mandar
            key={`${r.id}:${r.passo}:${r.refazer}`}
            r={r}
            ocupado={indo}
            aoConfirmar={(numero) =>
              void mandar(() => apiConsumo.numero(r.id, r.passo === 'abrir' ? 'abriu' : 'fechou', numero, r.versao), 'Não consegui guardar o número agora.', (novo) => {
                toast.success(novo.passo === 'feito' ? 'Guardado. A noite está medida.' : 'Guardado. Falta a foto de amanhã cedo.');
                aoMandar(novo);
              })
            }
          />
        )}
        {r && (r.fechou || r.abriu) && !r.refazer && (
          <Secao titulo="As duas fotos">
            <Pares>
              {r.fechou && <Par rotulo="Ao fechar">{linhaDaFoto(r.fechou)}</Par>}
              {r.abriu && <Par rotulo="Ao abrir">{linhaDaFoto(r.abriu)}</Par>}
              {r.agua && <Par rotulo="Passou">{litros(r.agua.litros)}</Par>}
            </Pares>
          </Secao>
        )}
        {r?.agua?.oQue === 'correu' && !r.resolvidoEm && (
          <Secao titulo="Enquanto isso">
            <ul className="list-disc space-y-1 pl-5 text-sm">
              <li>Feche o registro ao sair hoje. Se o relógio parar, é na loja.</li>
              <li>Olhe a descarga, a torneira e a máquina de gelo.</li>
            </ul>
            <Link href="/manutencao" className={LINK_DE_BOTAO}>
              Abrir pedido em Manutenção
            </Link>
          </Secao>
        )}
        {r && <p className={`break-words text-sm ${texto2}`}>{r.porQue}</p>}
        {r && aberto && presidente && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={BOTAO_DO_PE}
            disabled={indo}
            onClick={() =>
              void mandar(() => apiConsumo.cancelar(r.id, r.versao), 'Não consegui cancelar agora.', () => {
                toast.success('Pedido cancelado.');
                aoMandar(null);
                aoFechar();
              })
            }
          >
            Não precisa mais das fotos
          </Button>
        )}
      </div>
    </Gaveta>
  );
}

/** A foto propõe o número; o que vale é o que está no campo quando a pessoa confirma. */
function Mandar({ r, ocupado, aoConfirmar }: { r: RelogioNaTela; ocupado: boolean; aoConfirmar: (numero: string) => void }) {
  const id = useId();
  const [numero, setNumero] = useState('');
  const [lida, setLida] = useState<FotoLida | null>(null);
  const [falta, setFalta] = useState(false);
  const foto = useFoto<FotoLida>({
    mandar: (arquivo) => apiConsumo.foto(r.id, arquivo),
    aoChegar: (f) => {
      setLida(f);
      if (f.numero) {
        setNumero(f.numero);
        setFalta(false);
      }
    },
    semFoto: 'Você pode escrever o número.',
  });
  const abrindo = r.passo === 'abrir';
  return (
    <form
      className="space-y-4 border-t border-border pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!/\d/.test(numero)) {
          setFalta(true);
          document.getElementById(id)?.focus();
          return;
        }
        aoConfirmar(numero);
      }}
    >
      <h3 className="font-display text-base font-bold">{abrindo ? 'Ao abrir, antes de usar a água' : 'Hoje, ao fechar'}</h3>
      <CampoDaFoto
        f={foto}
        rotulo="Tirar a foto do relógio"
        indo="Lendo o número…"
        dito={lida?.texto ?? ''}
        dica="Chegue perto e pegue o visor inteiro. A foto serve só para ler o número, e não fica guardada."
        focoInicial
        aoTirar={() => setLida(null)}
      />
      <div className="space-y-1">
        <Label htmlFor={id}>O número do relógio, em m³</Label>
        <Input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          value={numero}
          maxLength={20}
          placeholder="1.284,60"
          aria-invalid={falta || undefined}
          aria-describedby={`${id}-dica`}
          onChange={(e) => {
            setNumero(limparNumero(e.target.value));
            setFalta(false);
          }}
        />
        <p id={`${id}-dica`} className={`break-words text-xs ${falta ? 'font-semibold' : texto2}`}>
          {falta ? 'Escreva o número que está no relógio, ou tire a foto.' : 'Confira com o relógio, com a vírgula. Os números vermelhos vêm depois dela.'}
        </p>
      </div>
      <Button type="submit" className={BOTAO_DO_PE} disabled={ocupado || !!foto.foto?.indo}>
        É isso, guardar
      </Button>
    </form>
  );
}
