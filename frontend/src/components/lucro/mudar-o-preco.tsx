'use client';

import { useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiLucro } from '@/lib/api-lucro';
import { diaBr } from '@/lib/conciliacao';
import { avisosDaPrevia, linhasDaPrevia, PEDE_RELER, type Lugar, type MudancaVista, type Previa, type Textos } from '@/lib/lucro-do-prato';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Faixa, Par, Pares } from '@/components/financeiro/contas/pecas';
import { usePin } from '@/components/financeiro/contas/pin';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { DialogoDePrecos } from './dialogo-de-precos';
import { useEnvioDePrecos } from './envio';
import { ID_DO_PRATO } from './gaveta-do-prato';

// MUDAR O PREÇO de um prato num lugar (LP-5): a conta do preço novo acompanha o que a pessoa digita, e só o preço que a prévia mostrou é o que
// vai, com o PIN. A conta é do servidor: enquanto ela não volta, o botão fica desligado.

const ID_DO_PRECO = 'lucro-preco';
/** Uma conta quando a pessoa para de digitar, e não uma por tecla. */
const ESPERA_MS = 400;

export type PrecoAMudar = { prato: string; nome: string; lugar: Lugar; /** O preço sugerido, em centavos. */ para: number | null };
type Conta = { tipo: 'sem' } | { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'ok'; para: number; v: Previa };

export function MudarOPreco({ alvo, textos, hoje, seguemOBalcao, aoFeito, aoReler, aoFechar }: {
  alvo: PrecoAMudar;
  textos: Textos;
  hoje: string;
  /** "o totem", "a TV": quem mostra o preço do balcão. */
  seguemOBalcao: readonly string[];
  aoFeito: (m: MudancaVista) => void;
  aoReler: () => void;
  aoFechar: () => void;
}) {
  const p = usePin(apiLucro.pin);
  const [valor, setValor] = useState(alvo.para === null ? '' : (alvo.para / 100).toFixed(2));
  const [conta, setConta] = useState<Conta>(alvo.para === null ? { tipo: 'sem' } : { tipo: 'lendo' });
  const [vez, setVez] = useState(0);
  const [feito, setFeito] = useState<MudancaVista | null>(null);
  const ler = useRef(soAMaisNova()).current;
  const espera = useRef(0);
  const reler = useRef(aoReler);
  reler.current = aoReler;
  const { prato, lugar } = alvo;
  const para = valor === '' ? null : Math.round(Number(valor) * 100);

  useEffect(() => {
    document.getElementById(ID_DO_PRECO)?.focus();
  }, []);

  useEffect(() => {
    ler.invalidar();
    if (para === null || para <= 0) {
      setConta({ tipo: 'sem' });
      return;
    }
    setConta({ tipo: 'lendo' });
    const t = setTimeout(
      () =>
        void ler(
          () => apiLucro.previa([{ prato, lugar, para }]),
          (v) => setConta({ tipo: 'ok', para, v }),
          (e) => {
            setConta({ tipo: 'erro', msg: handleApiError(e, 'Não consegui fazer a conta agora. Mude o preço ou tente de novo.') });
            if (e instanceof ApiError && e.code && PEDE_RELER.has(e.code)) reler.current();
          },
        ),
      espera.current,
    );
    espera.current = ESPERA_MS;
    return () => clearTimeout(t);
  }, [ler, para, prato, lugar, vez]);
  useEffect(() => () => ler.invalidar(), [ler]);

  const envio = useEnvioDePrecos({
    p, textos, enviar: apiLucro.mudar, aoReler,
    aoFeito: (m) => {
      setFeito(m);
      aoFeito(m);
    },
    aoRefazer: () => {
      espera.current = 0;
      setVez((n) => n + 1);
    },
  });

  const pronta = conta.tipo === 'ok' && conta.para === para ? conta.v : null;
  const plano = pronta?.pratos[0];
  const onde = textos.lugares[lugar].onde;
  return (
    <DialogoDePrecos
      titulo="Mudar o preço"
      botao="Mudar"
      oQue="Mudar o preço"
      p={p}
      envio={envio}
      feito={feito}
      textos={textos}
      hoje={hoje}
      voltarPara={ID_DO_PRATO}
      pronto={!!plano?.gravar.length}
      aoMandar={() => plano && void envio.mandar(plano.gravar)}
      aoFechar={aoFechar}
    >
      <p className="break-words">
        <b>{alvo.nome}</b>, só {onde}.
      </p>
      <div className="space-y-1">
        <Label htmlFor={ID_DO_PRECO}>Preço novo</Label>
        <InputMoeda
          id={ID_DO_PRECO}
          value={valor}
          disabled={envio.indo}
          onChange={(v) => {
            setValor(v);
            envio.limpar();
          }}
          className="max-w-[12rem]"
        />
      </div>
      <div role="status" className="min-h-[6.5rem] space-y-3">
        {conta.tipo === 'sem' && <p className={texto2}>Escreva o preço, com os centavos.</p>}
        {(conta.tipo === 'lendo' || (conta.tipo === 'ok' && !pronta)) && <p className={texto2}>Fazendo a conta…</p>}
        {conta.tipo === 'erro' && <Faixa tom="aviso">{conta.msg}</Faixa>}
        {pronta && plano && (
          <>
            <Pares>
              {linhasDaPrevia(plano, lugar, textos).map((l) => (
                <Par key={l.rotulo} rotulo={l.rotulo}>
                  {l.valor}
                </Par>
              ))}
            </Pares>
            {avisosDaPrevia([plano], textos, seguemOBalcao).map((x) => (
              <Faixa key={x} tom="aviso">
                {x}
              </Faixa>
            ))}
            <p className={`break-words ${texto2}`}>Dá para voltar ao de antes até {diaBr(pronta.voltaAte, hoje)}.</p>
          </>
        )}
      </div>
    </DialogoDePrecos>
  );
}
