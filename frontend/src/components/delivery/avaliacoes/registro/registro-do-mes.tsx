'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Eye } from 'lucide-react';
import { GavetaDoProblema } from '@/components/atendimento/problemas/gaveta-do-problema';
import { GavetaComResposta } from '@/components/delivery/avaliacoes/gaveta-com-resposta';
import { LinhaDoQuadro } from '@/components/delivery/avaliacoes/quadros';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Par, Pares } from '@/components/financeiro/contas/pecas';
import { Faixa, Quadro, SeloDoPrazo } from '@/components/prazos-pessoas/pecas';
import { falhaDePassagem } from '@/components/relatorios/leitura';
import { useBaixarPdf } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, SituacoesContadas, TituloLista, Vazio, texto2, type Coluna } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { handleApiError, podePerm } from '@/lib/api';
import { apiRegistro } from '@/lib/api-registro';
import { NA_CENTRAL, NO_MAXIMO, POR_VEZ } from '@/lib/avaliacoes';
import { comMaiuscula, nomeDoMes } from '@/lib/conciliacao';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { diaCurto } from '@/lib/prazos-pessoas';
import { mesAntes, nomeDaLinha, ondeEQuando, quandoChegou, SEM_FILTRO, SITUACOES, type FiltrosDoRegistro, type LinhaDoRegistro, type QueMes, type TelaDoRegistro } from '@/lib/registro-do-mes';
import { toast } from '@/lib/toast';
import { EscreverAReclamacao } from './escrever-a-reclamacao';
import { GavetaDaAnotada } from './gaveta-da-anotada';

// DELIVERY › AVALIAÇÕES › REGISTRO DO MÊS (fase RC4; protótipo `mockups/regem-avaliacoes-e-clientes.html`): o que reclamaram, onde, o que a loja fez e
// em quanto tempo, sem o nome de ninguém. As do cardápio, do iFood, da 99 e do Google entram sozinhas; a de outro lugar a equipe anota.

const TITULO = 'registro-do-mes-titulo';
const DE_NOVO_MS = 60_000;
const DIGITANDO_MS = 300;
/** "Janeiro, até hoje" e "Dezembro". Antes da primeira leitura a tela não sabe que mês é: quem diz é o servidor. */
const mesesNaTela = (hoje: string | undefined): { v: QueMes; rotulo: string }[] => [
  { v: 'este', rotulo: hoje ? `${comMaiuscula(nomeDoMes(hoje, hoje))}, até hoje` : 'Este mês' },
  { v: 'anterior', rotulo: hoje ? comMaiuscula(nomeDoMes(mesAntes(hoje), hoje)) : 'O mês passado' },
];

const colunas = (varias: boolean): Coluna<LinhaDoRegistro>[] => [
  { titulo: 'Quando', celula: (x) => <span className="whitespace-nowrap">{quandoChegou(x)}</span> },
  {
    titulo: 'Onde',
    celula: (x) => (
      <>
        <b className="block break-words">{x.lugarNome}</b>
        {varias && <span className={`block text-xs ${texto2}`}>{x.loja ?? 'Sem loja'}</span>}
      </>
    ),
  },
  { titulo: 'O que aconteceu', inteira: true, classe: 'min-w-56', celula: (x) => <span className="block break-words">{x.assunto}</span> },
  { titulo: 'O que foi feito', inteira: true, classe: 'min-w-56', celula: (x) => <NomeComApoio nome={<span className="font-normal">{x.feito}</span>} apoio={x.resolvida ? `Em ${diaCurto(x.resolvida)}` : undefined} /> },
  { titulo: 'Situação', celula: (x) => <SeloDoPrazo tom={x.resolvida ? 'ok' : 'warn'}>{x.resolvida ? 'Resolvida' : 'Aberta'}</SeloDoPrazo> },
];

type Lida = { t: TelaDoRegistro; chave: string; base: string; mes: QueMes; limite: number };

/** A lista com os filtros de agora. O alto da tela só depende do mês: fica da última leitura enquanto a lista nova não chega. */
function useRegistro(f: FiltrosDoRegistro, limite: number) {
  const chave = JSON.stringify([f.mes, f.sit, f.lugar, f.busca]);
  const base = JSON.stringify([f.mes, f.lugar, f.busca]);
  const [lida, setLida] = useState<Lida | null>(null);
  const [falha, setFalha] = useState('');
  const ler = useRef(soAMaisNova()).current;
  const pedido = useRef({ f, limite, chave, base });
  pedido.current = { f, limite, chave, base };

  const carregar = useCallback(() => {
    const p = pedido.current;
    void ler(
      async () => {
        const t = await apiRegistro.tela(p.f, p.limite);
        if (!Array.isArray(t?.itens) || !t.contagem || !t.numeros) throw new Error('Não consegui ler o registro do mês agora.');
        return t;
      },
      (t) => {
        setLida({ t, chave: p.chave, base: p.base, mes: p.f.mes, limite: p.limite });
        setFalha('');
      },
      (e) => {
        if (!falhaDePassagem(e)) setLida(null);
        setFalha(handleApiError(e, 'Não consegui ler o registro do mês agora.'));
      },
    );
  }, [ler]);
  useEffect(() => {
    setFalha('');
    carregar();
  }, [carregar, chave, limite]);
  useEffect(() => lerComAbaVisivel(carregar, DE_NOVO_MS), [carregar]);
  useEffect(() => () => ler.invalidar(), [ler]);

  return {
    // O mês trocado é outra tela: os números de um nunca aparecem com o nome do outro.
    t: lida && lida.mes === f.mes ? lida.t : null,
    hoje: lida?.t.hoje,
    daqui: lida?.chave === chave,
    contagemDaqui: lida?.base === base,
    lendoMais: !!lida && lida.limite !== limite && !falha,
    falha,
    carregar,
  };
}

export function RegistroDoMes() {
  const id = useId();
  const router = useRouter();
  const [f, setF] = useState<FiltrosDoRegistro>(SEM_FILTRO);
  const [digitada, setDigitada] = useState('');
  const [limite, setLimite] = useState(POR_VEZ);
  const [aberta, setAberta] = useState<LinhaDoRegistro | null>(null);
  const [anotando, setAnotando] = useState(false);
  const l = useRegistro(f, limite);
  const pdf = useBaixarPdf('Não consegui montar a lista agora. Tente de novo.');

  const filtrar = useCallback((muda: Partial<FiltrosDoRegistro>) => {
    setLimite(POR_VEZ);
    setF((antes) => ({ ...antes, ...muda }));
  }, []);
  useEffect(() => {
    const busca = digitada.trim();
    if (busca === f.busca) return;
    const relogio = setTimeout(() => filtrar({ busca }), DIGITANDO_MS);
    return () => clearTimeout(relogio);
  }, [digitada, f.busca, filtrar]);

  const { t } = l;
  const limpar = () => {
    setDigitada('');
    setLimite(POR_VEZ);
    setF((antes) => ({ ...SEM_FILTRO, mes: antes.mes }));
  };
  // Quem teve problema e o caso são do Atendimento, que pede a permissão dele: sem ela, a linha fica sem o "Abrir" em vez de abrir uma recusa.
  const abre = (x: LinhaDoRegistro): boolean => (x.tipo === 'problema' || x.tipo === 'atendimento' ? podePerm('pedidos') : x.tipo !== 'guardada');
  const abrir = (x: LinhaDoRegistro) => (x.tipo === 'atendimento' ? router.push(NA_CENTRAL(x.id)) : setAberta(x));
  const doMes = (
    <div className="w-full max-w-xs">
      <FiltroSelect id={`${id}-mes`} rotulo="Mês" opcoes={mesesNaTela(l.hoje)} valor={f.mes} aoMudar={(mes) => filtrar({ mes: mes as QueMes, lugar: '' })} />
    </div>
  );

  if (!t)
    return (
      <section className="space-y-4" aria-labelledby={TITULO}>
        <TituloLista id={TITULO} titulo="As reclamações" total={0} mostrando={0} um="reclamação" varios="reclamações" semLeitura />
        {doMes}
        {l.falha ? <Falhou msg={l.falha} tentar={l.carregar} /> : <Lendo />}
      </section>
    );

  const filtrando = !!(f.sit || f.lugar || f.busca);
  const fechar = () => setAberta(null);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className={`min-w-0 flex-1 basis-60 break-words text-sm ${texto2}`}>{ondeEQuando(t)}</p>
        {doMes}
      </div>
      <Faixa tom={t.faixa.tom} titulo={t.faixa.titulo}>
        {t.faixa.texto}
      </Faixa>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Quadro titulo="O mês em números">
          <div className="text-sm">
            <Pares>
              <Par rotulo="Reclamações">{t.numeros.total}</Par>
              <Par rotulo="Resolvidas">{t.numeros.resolvidas}</Par>
              <Par rotulo="Abertas">{t.numeros.abertas}</Par>
              <Par rotulo="Tempo até resolver">{t.numeros.demoraDita}</Par>
            </Pares>
          </div>
          <Button
            type="button"
            size="sm"
            className="h-auto min-h-10 whitespace-normal"
            disabled={pdf.baixando}
            onClick={() =>
              void pdf.baixar(async () => {
                const arquivo = await apiRegistro.lista(f.mes);
                toast.success('Baixou a lista do mês, sem o nome dos clientes.');
                return arquivo;
              })
            }
          >
            {pdf.baixando ? 'Montando a lista…' : 'Baixar a lista'}
          </Button>
          <p className={`text-sm ${texto2}`}>É o mês inteiro, sem os filtros. Na cidade de São Paulo, o fiscal pede a do mês e a do mês anterior.</p>
        </Quadro>
        <Quadro titulo="Outros lugares">
          <ul className="divide-y divide-border">
            {t.outros.map((o) => (
              <LinhaDoQuadro key={o.lugar} titulo={o.titulo} texto={o.texto}>
                {o.tom !== 'ok' && <SeloDoPrazo tom={o.tom}>{o.tom === 'crit' ? 'Atenção' : 'Espera a loja'}</SeloDoPrazo>}
              </LinhaDoQuadro>
            ))}
          </ul>
        </Quadro>
      </div>

      <section className="space-y-4" aria-labelledby={TITULO}>
        <TituloLista id={TITULO} titulo="As reclamações" total={t.numeros.total} mostrando={t.total} um="reclamação" varios="reclamações" extra={t.mesDito} semLeitura={!l.daqui}>
          <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={() => setAnotando(true)}>
            Anotar uma reclamação
          </Button>
        </TituloLista>
        {(l.contagemDaqui || !l.falha) && (
          <SituacoesContadas
            todas={{ rotulo: 'Todas', n: t.contagem.todas }}
            opcoes={SITUACOES.map((s) => ({ rotulo: s.rotulo, n: t.contagem[s.sit], tom: s.sit === 'aberta' && t.contagem.aberta ? ('aviso' as const) : undefined }))}
            valor={SITUACOES.findIndex((s) => s.sit === f.sit)}
            aoMudar={(i) => filtrar({ sit: SITUACOES[i]?.sit ?? '' })}
          />
        )}
        <Filtros>
          <FiltroBusca id={`${id}-busca`} valor={digitada} aoMudar={(v) => setDigitada(v.slice(0, 60))} placeholder="Buscar no que aconteceu" />
          <div className="col-span-2 md:col-span-1">
            <FiltroSelect
              id={`${id}-lugar`}
              rotulo="Lugar"
              todos="Todos os lugares"
              opcoes={t.lugares.map((x) => ({ v: x.lugar, rotulo: x.nome }))}
              valor={f.lugar}
              aoMudar={(v) => filtrar({ lugar: v as FiltrosDoRegistro['lugar'] })}
            />
          </div>
        </Filtros>
        {l.falha && <Falhou msg={l.daqui ? `${l.falha} O que está aqui é da leitura de antes.` : l.falha} tentar={l.carregar} />}
        {l.daqui ? (
          t.itens.length > 0 ? (
            <>
              <ListaDados
                legenda="As reclamações do mês, sem o nome do cliente"
                linhas={t.itens}
                chave={(x) => `${x.tipo}-${x.id}`}
                nome={nomeDaLinha}
                colunas={colunas(t.todasAsLojas)}
                acoes={(x) => (abre(x) ? [{ rotulo: 'Abrir', icone: Eye, aoClicar: abrir }] : [])}
              />
              {t.mais &&
                (limite < NO_MAXIMO ? (
                  <div className="flex justify-center">
                    <Button type="button" variant="outline" disabled={l.lendoMais} onClick={() => setLimite((n) => Math.min(NO_MAXIMO, n + POR_VEZ))}>
                      {l.lendoMais ? 'Lendo…' : 'Mostrar mais'}
                    </Button>
                  </div>
                ) : (
                  <p className={`text-center text-sm ${texto2}`}>A tela mostra até {NO_MAXIMO} de uma vez. A lista que se baixa traz todas.</p>
                ))}
            </>
          ) : filtrando ? (
            <Vazio aoLimpar={limpar} />
          ) : (
            <Vazio>
              <span className="w-full space-y-1">
                <b className="block text-foreground">Nenhuma reclamação em {t.mesDito}</b>
                <span className="block">As do cardápio, do iFood, da 99 e do Google entram sozinhas. A que chegou por outro lugar, você anota.</span>
              </span>
            </Vazio>
          )
        ) : (
          !l.falha && <Lendo />
        )}
      </section>

      {aberta?.tipo === 'problema' && <GavetaDoProblema key={aberta.id} id={aberta.id} nome={aberta.assunto} voltarPara={TITULO} aoFechar={fechar} aoMudar={l.carregar} />}
      {aberta?.tipo === 'avaliacao' && <GavetaComResposta key={aberta.id} id={aberta.id} nome={aberta.assunto} voltarPara={TITULO} aoFechar={fechar} aoMudar={l.carregar} />}
      {aberta?.tipo === 'anotada' && <GavetaDaAnotada key={aberta.id} id={aberta.id} nome={aberta.assunto} t={t} voltarPara={TITULO} aoFechar={fechar} aoMudar={l.carregar} />}
      {anotando && (
        <EscreverAReclamacao
          t={t}
          voltarPara={TITULO}
          aoFechar={() => setAnotando(false)}
          aoGravar={(nova) => {
            setAnotando(false);
            // A anotada num mês que não está na tela não some da vista: a lista vai para o mês dela.
            const mes: QueMes = nova.dia.slice(0, 7) === t.hoje.slice(0, 7) ? 'este' : 'anterior';
            if (mes === f.mes) l.carregar();
            else {
              setDigitada('');
              filtrar({ ...SEM_FILTRO, mes });
            }
          }}
        />
      )}
    </div>
  );
}

const Lendo = () => (
  <div aria-busy="true">
    <p className="sr-only" role="status">
      Lendo o registro do mês
    </p>
    <SkeletonList rows={5} />
  </div>
);
