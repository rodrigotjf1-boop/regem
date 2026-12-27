'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, Circle } from 'lucide-react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiPrazos } from '@/lib/api-prazos-pessoas';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import {
  assuntoDaAcao,
  diaBr,
  diaCurto,
  NA_SITUACAO,
  plural,
  type AcaoDaGaveta,
  type Feito,
  type GavetaDoPrazo as Prazo,
  type ParteDaGaveta,
  type PassoDoHistorico,
  type QualRecado,
} from '@/lib/prazos-pessoas';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { falhaDePassagem } from '@/components/relatorios/leitura';
import { BOTAO_DO_PE, Secao } from '@/components/financeiro/contas/pecas';
import { Button, buttonVariants } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { CompletarNaGaveta, FORM_DOS_DADOS } from './completar-na-gaveta';
import { DialogoDaAcao, DialogoDeDesfazer } from './dialogo-da-acao';
import { DialogoDoRecado } from './dialogo-do-recado';
import { imprimirPapel, verComprovante } from './papel';
import { Faixa, Fontes, ListaDeDatas, ListaDePares, OQueAconteceu, SeloDoPrazo } from './pecas';

// A GAVETA DE CADA PRAZO (protótipo `mockups/regem-prazos-das-pessoas.html`): o que é, as datas, o que fazer, os papéis, a regra com a fonte e
// o que aconteceu. Uma para todos os tipos: as partes, as frases e os botões vêm prontos do servidor, já com a régua de quem olha. Depois de
// gravar, ela mostra o estado que o servidor devolveu; o prazo que saiu da lista fecha a gaveta, com "Desfazer" no aviso.

const CORPO = 'prazo-corpo';

type Estado = { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'fora'; msg: string } | { tipo: 'pronto'; g: Prazo };
type Aberto = { tipo: 'acao'; acao: AcaoDaGaveta } | { tipo: 'recado'; q: QualRecado } | { tipo: 'desfazer'; passo: PassoDoHistorico } | null;
/** As telas de dentro que um botão da gaveta abre. */
export type IrPara = { para: 'ferias'; pessoa: string } | { para: 'sindicato' };

function Parte({ p }: { p: ParteDaGaveta }) {
  return (
    <Secao titulo={p.titulo}>
      <div className="space-y-3 text-sm">
        {p.datas.length > 0 && <ListaDeDatas datas={p.datas} />}
        {p.pares.length > 0 && <ListaDePares pares={p.pares} />}
        {p.passos.length > 0 && (
          <ol className="space-y-2">
            {p.passos.map((x) => (
              <li key={x.chave} className="flex items-start gap-2">
                {x.feitoEm ? <Check className="mt-0.5 h-4 w-4 flex-none text-ok" aria-hidden="true" /> : <Circle className={`mt-0.5 h-4 w-4 flex-none ${texto2}`} aria-hidden="true" />}
                <span className="min-w-0">
                  <span className="block break-words font-semibold">
                    {x.nome}
                    <span className="sr-only">{x.feitoEm ? ', feito' : ', falta'}</span>
                  </span>
                  <span className={`block break-words ${texto2}`}>{x.nota}</span>
                </span>
              </li>
            ))}
          </ol>
        )}
        {p.periodos.length > 0 && (
          <ul className="list-disc space-y-1 pl-5">
            {p.periodos.map((x) => (
              <li key={x.de}>
                <b>{plural(x.dias, 'dia', 'dias')}</b>: de {diaBr(x.de)} a {diaBr(x.ate)}
              </li>
            ))}
          </ul>
        )}
        {p.textos.map((t) => (
          <p key={`${t.nome ?? ''}${t.texto}`} className="break-words">
            {t.nome && <b className="block">{t.nome}</b>}
            {t.texto}
          </p>
        ))}
      </div>
    </Secao>
  );
}

export function GavetaDoPrazo({
  id,
  inicial,
  voltarPara,
  aoFechar,
  aoMudar,
  aoIr,
}: {
  id: string;
  /** A gaveta que uma gravação já devolveu: abre sem ler de novo. */
  inicial?: Prazo | null;
  voltarPara: string;
  aoFechar: () => void;
  /** Alguma coisa foi gravada, ou o prazo mudou no meio: a lista precisa ser lida de novo. */
  aoMudar: () => void;
  aoIr: (para: IrPara) => void;
}) {
  const [estado, setEstado] = useState<Estado>(inicial ? { tipo: 'pronto', g: inicial } : { tipo: 'lendo' });
  const [aberto, setAberto] = useState<Aberto>(null);
  const [gravando, setGravando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const ler = useRef(soAMaisNova()).current;
  // Depois do "Nasceu" a linha é outra: o que vale é o id da gaveta que está na tela.
  const atual = useRef(inicial?.id ?? id);
  const jaVeio = useRef(!!inicial);

  const trocar = useCallback((g: Prazo) => {
    atual.current = g.id;
    setEstado({ tipo: 'pronto', g });
  }, []);
  const carregar = useCallback(() => {
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'lendo' }));
    void ler(() => apiPrazos.ver(atual.current), trocar, (e) => {
      if (e instanceof ApiError && e.status === 404) return setEstado({ tipo: 'fora', msg: handleApiError(e, 'Este prazo não está mais na lista.') });
      const msg = handleApiError(e, 'Não consegui abrir este prazo agora.');
      // A releitura que falhou de passagem não apaga o que já estava na tela.
      setEstado((antes) => (antes.tipo === 'pronto' && falhaDePassagem(e) ? antes : { tipo: 'erro', msg }));
    });
  }, [ler, trocar]);
  useEffect(() => {
    if (jaVeio.current) jaVeio.current = false;
    else carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);

  const desfazerPeloAviso = async (eventoId: string) => {
    try {
      await apiPrazos.desfazer(eventoId);
      toast.success('Desfeito. O prazo voltou a contar como antes.');
    } catch (e) {
      toast.error(handleApiError(e, 'Não deu para desfazer agora. Tente de novo pela gaveta do prazo.'));
    }
    aoMudar();
  };
  const gravou = (f: Feito, frase: string, saiDaLista: boolean) => {
    setAberto(null);
    aoMudar();
    if (f.gaveta) {
      ler.invalidar();
      trocar(f.gaveta);
      toast.success(frase);
      return;
    }
    const dito = saiDaLista ? `${frase} O prazo saiu da lista.` : frase;
    if (f.evento.podeDesfazer) toast.comAcao('success', dito, { rotulo: 'Desfazer', aoClicar: () => void desfazerPeloAviso(f.evento.id) });
    else toast.success(dito);
    aoFechar();
  };
  const mudouNoMeio = (agora: Prazo | null, frase: string) => {
    setAberto(null);
    aoMudar();
    toast.error(frase, 9000);
    if (!agora) return aoFechar();
    ler.invalidar();
    trocar(agora);
  };

  const g = estado.tipo === 'pronto' ? estado.g : null;

  const tocar = (a: AcaoDaGaveta) => {
    if (!g) return;
    if (a.chave === 'escolher_data' && g.colaboradorId) return aoIr({ para: 'ferias', pessoa: g.colaboradorId });
    if (a.chave === 'ver_convencao') return aoIr({ para: 'sindicato' });
    if (a.chave === 'imprimir') return void imprimirPapel(g.id);
    const assunto = assuntoDaAcao(a.chave);
    if (assunto) setAberto({ tipo: 'recado', q: { assunto, de: g.id } });
    else if (a.dialogo) setAberto({ tipo: 'acao', acao: a });
  };
  const abrirComprovante = async () => {
    if (ocupado || !g) return;
    setOcupado(true);
    await verComprovante(g.id);
    setOcupado(false);
  };

  let corpo: React.ReactNode;
  if (estado.tipo === 'lendo')
    corpo = (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando o prazo…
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
    const x = estado.g;
    corpo = (
      <div id={CORPO} tabIndex={-1} className="space-y-4 focus:outline-none" data-prazo={x.tipo}>
        <div className="space-y-2">
          <p className="break-words text-sm">
            <b>{x.quem}</b>
            {x.meta && ` · ${x.meta}`}
          </p>
          <div className="flex flex-wrap gap-1.5">
            <SeloDoPrazo tom={NA_SITUACAO[x.situacao].tom}>{NA_SITUACAO[x.situacao].nome}</SeloDoPrazo>
            {x.marca && <SeloDoPrazo tom="neu">{x.marca}</SeloDoPrazo>}
            {x.adiadoAte && <SeloDoPrazo tom="info">Lembrar em {diaCurto(x.adiadoAte)}</SeloDoPrazo>}
          </div>
        </div>
        <Faixa tom={x.topo.tom} titulo={x.topo.titulo}>
          {x.topo.texto}
        </Faixa>
        {x.tipo === 'falta' && x.colaboradorId && x.acoes.some((a) => a.chave === 'completar') && (
          <CompletarNaGaveta
            pessoaId={x.colaboradorId}
            aoOcupar={setGravando}
            aoGravar={(nome, falta) => {
              aoMudar();
              if (falta) {
                toast.success(`Gravado. De ${nome} ainda falta ${falta}.`);
                carregar();
                return;
              }
              toast.success(`Gravado. Os prazos de ${nome} já aparecem.`);
              aoFechar();
            }}
          />
        )}
        {x.partes.map((p) => (
          <Parte key={p.titulo} p={p} />
        ))}
        {x.comComprovante && (
          <Secao titulo="O comprovante">
            <Button type="button" variant="outline" size="sm" disabled={ocupado} onClick={() => void abrirComprovante()}>
              Abrir o comprovante
            </Button>
          </Secao>
        )}
        <Fontes fontes={x.fontes} />
        <OQueAconteceu historico={x.historico} aoDesfazer={(passo) => setAberto({ tipo: 'desfazer', passo })} />
      </div>
    );
  }

  return (
    <>
      <Gaveta
        titulo={g?.titulo ?? 'Prazo'}
        aoFechar={aoFechar}
        media
        fecharNoFundo
        voltarPara={voltarPara}
        rodape={
          <>
            {!g?.acoes.some((a) => a.principal) && (
              <Button type="button" variant="outline" onClick={aoFechar}>
                Fechar
              </Button>
            )}
            {g?.acoes.map((a) => {
              const tipo = a.principal ? 'default' : 'outline';
              if (a.rota)
                return (
                  <Link key={a.chave} href={a.rota} className={cn(buttonVariants({ variant: tipo }), BOTAO_DO_PE)}>
                    {a.rotulo}
                  </Link>
                );
              if (a.chave === 'completar')
                return (
                  <Button key={a.chave} type="submit" form={FORM_DOS_DADOS} variant={tipo} className={BOTAO_DO_PE} disabled={gravando}>
                    {gravando ? 'Gravando…' : a.rotulo}
                  </Button>
                );
              return (
                <Button key={a.chave} type="button" variant={tipo} className={BOTAO_DO_PE} disabled={gravando} onClick={() => tocar(a)}>
                  {a.rotulo}
                </Button>
              );
            })}
          </>
        }
      >
        {corpo}
      </Gaveta>
      {g && aberto?.tipo === 'acao' && <DialogoDaAcao key={aberto.acao.chave} acao={aberto.acao} prazo={g} voltarPara={CORPO} aoFechar={() => setAberto(null)} aoGravar={gravou} aoMudar={mudouNoMeio} />}
      {aberto?.tipo === 'recado' && (
        <DialogoDoRecado
          q={aberto.q}
          voltarPara={CORPO}
          aoFechar={() => setAberto(null)}
          aoMandar={(agora) => {
            aoMudar();
            if (!agora) return carregar();
            ler.invalidar();
            trocar(agora);
          }}
        />
      )}
      {aberto?.tipo === 'desfazer' && (
        <DialogoDeDesfazer
          passo={aberto.passo}
          voltarPara={CORPO}
          aoFechar={() => setAberto(null)}
          aoDesfazer={(agora) => {
            setAberto(null);
            aoMudar();
            toast.success('Desfeito. O prazo voltou a contar como antes.');
            if (!agora) return aoFechar();
            ler.invalidar();
            trocar(agora);
          }}
        />
      )}
    </>
  );
}
