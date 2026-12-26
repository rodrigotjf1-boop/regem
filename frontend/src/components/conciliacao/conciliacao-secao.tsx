'use client';

import { useEffect, useRef, useState } from 'react';
import { getUnidadeAtual, handleApiError } from '@/lib/api';
import { apiConciliacao } from '@/lib/api-conciliacao';
import {
  comMaiuscula,
  enderecoDoBanco,
  fraseDaLeitura,
  nomeDoMes,
  primeiraVez,
  SEM_FILTRO,
  semExtratoDoMes,
  type Feito,
  type FiltroDoMes,
  type MesDaConciliacao,
} from '@/lib/conciliacao';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { cn } from '@/lib/utils';
import { ImportarExtrato } from '@/components/banco/importar-extrato';
import { useLeitura } from '@/components/financeiro/contas/leitura';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroSelect, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { MesFechado, PrimeiraVez, quandoFoi, SemOExtrato } from './avisos-do-mes';
import { FecharOMes, ReabrirOMes } from './dialogos-do-mes';
import { GavetaDoRecebivel, type Alvo } from './gaveta-do-recebivel';
import { ListaDosRecebiveis } from './lista-dos-recebiveis';
import { MarcarPixDevolvido } from './marcar-pix-devolvido';
import { ContaDoMes, OQuePede, OsMeses, PorCanal } from './quadros-do-mes';

// FINANCEIRO › BANCO E REPASSES › CONCILIAÇÃO (protótipo `mockups/regem-conciliacao.html`, CN-1 a CN-18), só do presidente. Cada linha é
// um recebível: o que devia cair no banco e o que caiu, no mês do extrato. Os quadros do alto, as situações contadas e as linhas vêm de
// uma leitura só do servidor; a tela guarda com que mês e filtro ela foi feita (V64). Nenhuma ação daqui paga nem move dinheiro.

const NAO_ABRIU = 'Não consegui abrir a conciliação agora. O extrato importado continua guardado, e os avisos do Mister continuam saindo.';

type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string } | { tipo: 'pronto'; m: MesDaConciliacao; filtro: FiltroDoMes; velha?: string };
type Painel = { tipo: 'importar' } | { tipo: 'marcar' } | { tipo: 'fechar' | 'reabrir'; mes: string };
const mesmoFiltro = (a: FiltroDoMes, b: FiltroDoMes) => (Object.keys(SEM_FILTRO) as (keyof FiltroDoMes)[]).every((k) => a[k] === b[k]);

export function ConciliacaoSecao({ inicial, aoAbrirAjustes }: {
  /** O mês e o recebível do endereço: o Mister e a tela das taxas chegam por ele. */
  inicial: { mes: string | null; recebivel: string | null };
  aoAbrirAjustes: () => void;
}) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [f, setF] = useState<FiltroDoMes>({ ...SEM_FILTRO, mes: inicial.mes });
  const [texto, setTexto] = useState('');
  const [vez, setVez] = useState(0);
  const [lendo, setLendo] = useState(true);
  const [alvo, setAlvo] = useState<Alvo | null>(() => (inicial.recebivel ? { mes: inicial.mes ?? hojeNaLoja().slice(0, 7), chave: inicial.recebivel } : null));
  const [painel, setPainel] = useState<Painel | null>(null);
  const ler = useRef(soAMaisNova()).current;
  const { l: meses, carregar: lerMeses } = useLeitura(apiConciliacao.meses, vez, 'Não consegui ler os meses agora.');
  // As lojas da última leitura boa: os seletores continuam na tela quando uma leitura falha.
  const conhecida = useRef<MesDaConciliacao | null>(null);
  const filtrar = (campos: Partial<FiltroDoMes>) => setF((a) => ({ ...a, pagina: 1, ...campos }));

  // A busca espera a pessoa parar de digitar (uma leitura, não uma por letra).
  useEffect(() => {
    const t = setTimeout(() => setF((a) => (a.busca === texto.trim() ? a : { ...a, pagina: 1, busca: texto.trim() })), 300);
    return () => clearTimeout(t);
  }, [texto]);

  useEffect(() => {
    setLendo(true);
    void ler(
      () => apiConciliacao.mes(f),
      (m) => {
        conhecida.current = m;
        setEstado({ tipo: 'pronto', m, filtro: f });
      },
      (e) => {
        const msg = handleApiError(e, NAO_ABRIU);
        setEstado((antes) => (antes.tipo === 'pronto' && mesmoFiltro(antes.filtro, f) ? { ...antes, velha: msg } : { tipo: 'erro', msg }));
      },
      () => setLendo(false),
    );
  }, [ler, f, vez]);
  useEffect(() => () => ler.invalidar(), [ler]);

  const recarregar = () => {
    ler.invalidar();
    setVez((n) => n + 1);
  };
  const limpar = () => {
    setTexto('');
    filtrar({ situacao: 'todas', canal: '', busca: '' });
  };
  const fecharGaveta = () => {
    setAlvo(null);
    if (window.location.search) window.history.replaceState(null, '', enderecoDoBanco());
  };
  const fecharPainel = () => setPainel(null);
  const relerDoPainel = () => {
    fecharPainel();
    recarregar();
  };

  const m = estado.tipo === 'pronto' ? estado.m : null;
  const base = m ?? conhecida.current;
  const hoje = base?.hoje ?? hojeNaLoja();
  const lojas = base?.lojas ?? [];
  const loja = lojas.find((x) => x.id === f.loja)?.nome ?? null;
  const doTopo = lojas.find((x) => x.id === getUnidadeAtual())?.nome;
  const escolhido = f.mes ?? base?.mes ?? hoje.slice(0, 7);

  // Os meses que se pode escolher; sem a leitura deles, só o que está na tela.
  const osMeses = meses.tipo === 'ok' ? meses.v.meses.map((x) => ({ mes: x.mes, situacao: x.situacao })) : [];
  if (!osMeses.some((x) => x.mes === escolhido)) osMeses.push({ mes: escolhido, situacao: base?.mes === escolhido ? base.situacao : 'aberto' });

  const seletores = (
    <div className={cn('grid w-full grid-cols-1 gap-3 sm:w-auto', lojas.length > 1 && 'sm:grid-cols-2')}>
      <FiltroSelect
        id="conciliacao-mes"
        rotulo="Mês do extrato"
        opcoes={osMeses.map((x) => ({ v: x.mes, rotulo: `${comMaiuscula(nomeDoMes(x.mes, hoje))} (${x.situacao === 'fechado' ? 'fechado' : 'em aberto'})` }))}
        valor={escolhido}
        aoMudar={(mes) => filtrar({ mes })}
      />
      {lojas.length > 1 && (
        <FiltroSelect id="conciliacao-loja" rotulo="Loja" todos="Todas as lojas" opcoes={lojas.map((x) => ({ v: x.id, rotulo: x.nome }))} valor={f.loja} aoMudar={(v) => filtrar({ loja: v })} />
      )}
    </div>
  );
  const alto = (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <p className={`min-w-0 flex-1 basis-72 break-words text-sm ${texto2}`} role="status">
        {m ? fraseDaLeitura(m.leitura, m.loja ? m.lojas.filter((x) => x.id === m.loja) : m.lojas, m.hoje, (iso) => quandoFoi(iso, m.hoje)).join(' · ') : ''}
      </p>
      {seletores}
    </div>
  );

  // O extrato importado entra na loja escolhida no alto do app, e não na do filtro daqui: com mais de uma, a tela diz qual é.
  const ondeEntra = lojas.length > 1 && doTopo && (
    <p className={`break-words text-sm ${texto2}`}>
      O extrato importado entra na {doTopo}, a loja escolhida no alto do Regem.
      {loja && loja !== doTopo ? ` Para o da ${loja}, escolha a ${loja} lá antes.` : ''}
    </p>
  );
  const importar = () => setPainel({ tipo: 'importar' });

  let corpo: React.ReactNode;
  if (estado.tipo === 'carregando')
    corpo = (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando a conciliação…
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  else if (estado.tipo === 'erro')
    corpo = (
      <>
        {seletores}
        <Card className="flex flex-wrap items-center gap-3 p-4 text-sm" role="alert">
          <span className="min-w-0 flex-1 basis-60 break-words">{estado.msg}</span>
          <Button type="button" variant="outline" size="sm" onClick={recarregar}>
            Tentar de novo
          </Button>
        </Card>
      </>
    );
  else if (primeiraVez(estado.m.leitura) && !estado.m.loja)
    corpo = (
      <>
        <PrimeiraVez aoImportar={importar} />
        {ondeEntra}
      </>
    );
  else {
    const x = estado.m;
    const semExtrato = x.situacao === 'aberto' && semExtratoDoMes(x.leitura, x.mes);
    corpo = (
      <div className={cn('space-y-4', lendo && 'opacity-70')} aria-busy={lendo}>
        {estado.velha && (
          <Card className="flex flex-wrap items-center gap-3 p-3 text-sm" role="alert">
            <span className="min-w-0 flex-1 basis-60 break-words">{estado.velha} A tela é a da leitura de antes.</span>
            <Button type="button" variant="outline" size="sm" onClick={recarregar}>
              Tentar de novo
            </Button>
          </Card>
        )}
        {alto}
        {x.situacao === 'fechado' && <MesFechado m={x} aoReabrir={() => setPainel({ tipo: 'reabrir', mes: x.mes })} />}
        {semExtrato && <SemOExtrato m={x} loja={x.loja ? (x.lojas.find((y) => y.id === x.loja)?.nome ?? null) : null} aoImportar={importar} />}
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <div className="min-w-0 space-y-4">
            <ContaDoMes m={x} />
            <OsMeses
              l={meses}
              m={x}
              carregar={lerMeses}
              aoVer={(mes) => filtrar({ mes })}
              aoFechar={(mes) => setPainel({ tipo: 'fechar', mes })}
              aoReabrir={(mes) => setPainel({ tipo: 'reabrir', mes })}
            />
          </div>
          <OQuePede m={x} aoAbrir={(chave) => setAlvo({ mes: x.mes, chave })} />
          <PorCanal m={x} />
        </div>
        <ListaDosRecebiveis m={x} f={f} texto={texto} aoTexto={setTexto} aoFiltrar={filtrar} aoLimpar={limpar} aoAbrir={(chave) => setAlvo({ mes: x.mes, chave })}>
          <Button type="button" onClick={importar}>
            ＋ Importar o extrato
          </Button>
          <Button type="button" variant="outline" onClick={() => setPainel({ tipo: 'marcar' })}>
            Marcar um Pix devolvido
          </Button>
          <Button type="button" variant="outline" onClick={aoAbrirAjustes}>
            Ajustes
          </Button>
        </ListaDosRecebiveis>
        {ondeEntra}
      </div>
    );
  }

  const doMes = { hoje, lojas, aoFechar: fecharPainel, aoReler: relerDoPainel };
  return (
    <div className="space-y-4">
      {corpo}
      {alvo && <GavetaDoRecebivel key={`${alvo.mes}:${alvo.chave}`} alvo={alvo} mesDaLista={m?.mes ?? null} aoFechar={fecharGaveta} aoMudar={recarregar} aoIr={setAlvo} />}
      {painel?.tipo === 'importar' && <ImportarExtrato aoFechar={fecharPainel} aoImportar={recarregar} />}
      {painel?.tipo === 'marcar' && (
        <MarcarPixDevolvido
          {...doMes}
          aoFeito={(r: Feito) => {
            relerDoPainel();
            if (r.chave) setAlvo({ mes: r.mes, chave: r.chave });
          }}
        />
      )}
      {painel?.tipo === 'fechar' && <FecharOMes {...doMes} mes={painel.mes} aoFeito={relerDoPainel} />}
      {painel?.tipo === 'reabrir' && (
        <ReabrirOMes
          {...doMes}
          mes={painel.mes}
          aoFeito={(r: Feito) => {
            // Quem reabre vai mexer nele: a tela passa para o mês reaberto.
            filtrar({ mes: r.mes });
            relerDoPainel();
          }}
        />
      )}
    </div>
  );
}
