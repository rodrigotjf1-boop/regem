'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiCaixa } from '@/lib/api-caixa-90-dias';
import { caixaLigado, type Caixa90Dias, type ChaveDaSaida } from '@/lib/caixa-90-dias';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Partes } from '@/components/ui/partes';
import { Falhou } from '../contas/leitura';
import { Faixa } from '../contas/pecas';
import { AjustesDoCaixaNaTela } from './ajustes-do-caixa';
import { CaixaDosDias, type AbertoNaTela } from './caixa-dos-dias';
import { CustoDoDinheiroNaTela } from './custo-do-dinheiro';
import { DialogosDoCaixa, type DialogoDoCaixa } from './dialogos';
import { GavetaDaSaida, GavetaDaSemana } from './gavetas';
import { Reais } from './pecas';
import { NAO_LEU_O_CAIXA, type PortaDoCaixa } from './porta';

// FINANCEIRO › CONTAS A PAGAR › CAIXA DOS PRÓXIMOS DIAS e QUANTO CUSTA O DINHEIRO (protótipo `mockups/regem-caixa-e-contratos.html`, fases CX1 e
// CX2): no lugar do quadro do fluxo de 30 dias, e só com o caixa ligado. Só do presidente. Nada daqui paga, antecipa nem contrata; só o recado ao
// fornecedor sai, com os contratos ligados e "enviar 1" digitado.

const TITULO = 'caixa-dos-proximos-dias';
type Parte = 'dias' | 'dinheiro';
const PARTES: { key: Parte; label: string }[] = [
  { key: 'dias', label: 'Caixa dos próximos dias' },
  { key: 'dinheiro', label: 'Quanto custa o dinheiro' },
];

/** Enquanto não se sabe se está ligado, nada aparece: a página não troca de quadro na frente da pessoa. */
export function BlocoDoCaixa({ porta, tentar }: { porta: PortaDoCaixa; tentar: () => void }) {
  if (porta.tipo === 'lendo' || porta.tipo === 'desligada') return null;
  return (
    <section className="space-y-4" aria-labelledby={TITULO}>
      {porta.tipo === 'ligada' ? (
        <Ligado primeira={porta.primeira} aoDesligar={tentar} />
      ) : (
        <>
          <h2 id={TITULO} tabIndex={-1} className="font-display text-xl font-bold outline-none">
            Caixa dos próximos dias
          </h2>
          {porta.tipo === 'gerente' ? (
            <Faixa tom="info" titulo="O caixa é só do presidente">
              Você vê as contas da sua loja em Contas a pagar, sem o saldo do banco.
            </Faixa>
          ) : (
            <Falhou msg={porta.msg} tentar={tentar} />
          )}
        </>
      )}
    </section>
  );
}

function Ligado({ primeira, aoDesligar }: { primeira: Caixa90Dias; aoDesligar: () => void }) {
  const [c, setC] = useState(primeira);
  const [se, setSe] = useState<ChaveDaSaida | ''>('');
  const [lendo, setLendo] = useState(false);
  const [falha, setFalha] = useState('');
  const [parte, setParte] = useState<Parte>('dias');
  const [nosAjustes, setNosAjustes] = useState(false);
  const [aberto, setAberto] = useState<AbertoNaTela>(null);
  const [dialogo, setDialogo] = useState<DialogoDoCaixa | null>(null);
  /** Muda a cada gravação: o que lê à parte lê de novo. */
  const [vez, setVez] = useState(0);
  const ler = useRef(soAMaisNova()).current;
  useEffect(() => () => ler.invalidar(), [ler]);

  const carregar = useCallback(
    (com: ChaveDaSaida | '') => {
      setSe(com);
      setLendo(true);
      void ler(
        () => apiCaixa.ler(com),
        (r) => {
          setLendo(false);
          setFalha('');
          if (!caixaLigado(r)) return aoDesligar();
          setC(r);
          setSe(r.conta?.se ?? '');
        },
        (e) => {
          setLendo(false);
          if (e instanceof ApiError && [403, 404, 409].includes(e.status)) return aoDesligar();
          // O que está na tela é a última conta lida, e o seletor volta para o "E se…" dela.
          setSe(ultimo.current);
          setFalha(handleApiError(e, NAO_LEU_O_CAIXA));
        },
      );
    },
    [ler, aoDesligar],
  );
  const ultimo = useRef<ChaveDaSaida | ''>('');
  ultimo.current = c.conta?.se ?? '';
  /** Depois de gravar, a conta volta a ser a de agora: a saída escolhida pode já ter virado data combinada. */
  const mudou = () => {
    setAberto(null);
    setVez((n) => n + 1);
    carregar('');
  };

  // O link de um aviso (`?caixa=dias`, `?caixa=dinheiro` ou `?caixa=ajustes`) abre na parte dele, já na tela.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('caixa');
    if (q === null) return;
    if (q === 'dinheiro') setParte('dinheiro');
    if (q === 'ajustes') setNosAjustes(true);
    const titulo = document.getElementById(TITULO);
    titulo?.scrollIntoView({ block: 'start' });
    titulo?.focus({ preventScroll: true });
  }, []);

  const irPara = (p: Parte) => {
    setAberto(null);
    setParte(p);
  };
  const conta = c.conta;
  const semana = aberto?.gaveta === 'semana' ? conta?.semanas.find((s) => s.id === aberto.id) : undefined;
  const saida = aberto?.gaveta === 'saida' ? conta?.opcoes.find((o) => o.chave === aberto.chave) : undefined;

  if (nosAjustes)
    return (
      <AjustesDoCaixaNaTela
        aoSalvar={mudou}
        aoVoltar={() => {
          setNosAjustes(false);
          requestAnimationFrame(() => document.getElementById(TITULO)?.focus());
        }}
      />
    );
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <h2 id={TITULO} tabIndex={-1} className="font-display text-xl font-bold outline-none">
            {PARTES.find((p) => p.key === parte)!.label}
          </h2>
          {parte === 'dias' && (
            <p className={`break-words text-sm ${texto2}`}>
              {c.saldo ? (
                <>
                  {c.saldo.de === 'extrato' ? 'Saldo no banco' : 'Saldo'}: <Reais centavos={c.saldo.centavos} forte className="text-foreground" /> · {c.saldo.texto}
                </>
              ) : (
                'Sem o saldo de hoje'
              )}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {parte === 'dias' && c.saldo?.de === 'digitado' && (
            <Button type="button" size="sm" variant="outline" onClick={() => setDialogo({ qual: 'saldo' })}>
              Dizer outro saldo
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" onClick={() => setNosAjustes(true)}>
            Ajustes do caixa
          </Button>
        </div>
      </div>
      <Partes rotulo="Partes do caixa" partes={PARTES} ativa={parte} aoEscolher={irPara} />
      {falha && <Falhou msg={`${falha} O que está abaixo é o que eu já tinha lido.`} tentar={() => carregar(se)} />}
      {parte === 'dias' ? (
        <CaixaDosDias c={c} se={se} lendo={lendo} aoEscolher={carregar} abrir={setDialogo} aoVer={setAberto} vez={vez} />
      ) : (
        <CustoDoDinheiroNaTela vez={vez} abrir={setDialogo} />
      )}
      {semana && conta && <GavetaDaSemana s={semana} opcoes={conta.opcoes} aoFechar={() => setAberto(null)} aoVerSaida={(o) => setAberto({ gaveta: 'saida', chave: o.chave })} />}
      {saida && <GavetaDaSaida o={saida} aoFechar={() => setAberto(null)} abrir={setDialogo} aoDinheiro={() => irPara('dinheiro')} />}
      {dialogo && <DialogosDoCaixa d={dialogo} aoFechar={() => setDialogo(null)} aoMudar={mudou} />}
    </>
  );
}
