'use client';

import { useId, useState } from 'react';
import { apiAcidentes } from '@/lib/api-saude-acidentes';
import { apiLoja } from '@/lib/api-saude-loja';
import { LIMITES_DO_CASO, type DialogosDoCaso } from '@/lib/saude-acidentes';
import { toast } from '@/lib/toast';
import { BOTAO_DO_PE, Marca } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { Faixa, LinkDoRegem } from '@/components/prazos-pessoas/pecas';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { doErro, useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { CampoDeTexto, useOQueNaoCabe } from '../campo-de-texto';
import { Dica } from '../pecas';
import type { PropsNoCaso } from './comum';

// MANDAR AO CONTADOR: o texto pronto, que a pessoa confere e muda, com o PIN de aprovação. Leva dado de uma pessoa, e por isso o PIN. O Regem
// não envia nada ao governo: quem comunica é o contador, e o caso só fecha com o número que ele devolve.

type ParaMandar = NonNullable<DialogosDoCaso['mandar']>;
type Quem = ParaMandar['pessoas'][number];

const lerOPin = () => apiLoja.pin();
const DO_TEXTO = { rotulo: 'O que vai', maximo: LIMITES_DO_CASO.texto, linhas: 13 } as const;

export function MandarAoContador(p: PropsNoCaso) {
  const { mandar } = p.c.dialogos;
  if (!mandar) return null;
  return mandar.impede ? <SoParaCopiar {...p} m={mandar} impede={mandar.impede} /> : <ComOPin {...p} m={mandar} />;
}

function ComOPin({ c, m, voltarPara, aoFechar, aoGravar, aoErro }: PropsNoCaso & { m: ParaMandar }) {
  const id = useId();
  const pin = usePin(lerOPin);
  const envio = useEnvio(pin);
  const naoCabe = useOQueNaoCabe();
  const [texto, setTexto] = useState(m.texto);
  const [pessoas, setPessoas] = useState<Quem[]>(m.pessoas);
  const [quem, setQuem] = useState<string[]>(m.pessoas.map((x) => x.id));
  const limpo = texto.trim();
  const vao = pessoas.filter((x) => quem.includes(x.id));
  const pronto = limpo.length >= 2 && vao.length > 0 && pin.completo;
  const enviar = () => {
    if (!pronto) return;
    const oQue = { texto: limpo, pessoas: vao.map((x) => x.id), versao: c.versao };
    void envio.mandar(
      oQue,
      (pedido) => apiAcidentes.mandar(c.id, { ...oQue, pedido, pin: pin.pin }),
      aoGravar,
      (e) => {
        // Quem recebe no escritório mudou: a lista de agora entra no lugar, e a pessoa confere antes de mandar de novo.
        const { pessoas: agora } = doErro<{ pessoas: Quem[] }>(e);
        if (e.code === 'QUEM_RECEBE_MUDOU' && Array.isArray(agora)) {
          setPessoas(agora);
          setQuem(agora.map((x) => x.id));
          return false;
        }
        return naoCabe.daRecusa(e) || aoErro(e);
      },
    );
  };
  return (
    <QuadroDoEnvio titulo="Mandar ao contador" confirmar="Mandar" pronto={pronto} largura="lg" voltarPara={voltarPara} envio={envio} p={pin} aoFechar={aoFechar} aoEnviar={enviar}>
      <p className="break-words" tabIndex={-1} data-foco-inicial>
        {vao.length === 1 ? (
          <>
            Vai para <b>{vao[0].nome}</b>, por um link com código.
          </>
        ) : (
          'Cada pessoa recebe um link com código.'
        )}{' '}
        Quem envia a comunicação ao governo é o contador.
      </p>
      {pessoas.length > 1 && (
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-semibold">Quem recebe</legend>
          {pessoas.map((x) => (
            <Marca key={x.id} id={`${id}-${x.id}`} marcada={quem.includes(x.id)} aoMudar={(v) => setQuem((a) => (v ? [...a, x.id] : a.filter((y) => y !== x.id)))}>
              {x.nome}
            </Marca>
          ))}
        </fieldset>
      )}
      <CampoDeTexto
        id={`${id}-texto`}
        {...DO_TEXTO}
        dica="Confira antes de mandar. O que você mudar aqui vai assim, e a ficha continua como está."
        valor={texto}
        naoCabem={naoCabe.em('texto')}
        aoMudar={(v) => {
          naoCabe.limpar('texto');
          setTexto(v);
        }}
      />
      <BlocoDoPin p={pin} id={`${id}-pin`} oQue="Mandar ao contador" aoConfirmar={enviar} />
    </QuadroDoEnvio>
  );
}

/** Por aqui não sai: o motivo, onde se resolve, e o texto para mandar por fora enquanto o prazo corre. */
function SoParaCopiar({ m, impede, voltarPara, aoFechar, aoAbrir }: PropsNoCaso & { m: ParaMandar; impede: NonNullable<ParaMandar['impede']> }) {
  const id = useId();
  const [texto, setTexto] = useState(m.texto);
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(texto);
      toast.success('Texto copiado.');
    } catch {
      toast.error('Não consegui copiar. Selecione o texto e copie à mão.');
    }
  };
  return (
    <Dialogo
      titulo="Mandar ao contador"
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      largura="lg"
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => aoAbrir('numero')}>
            Já tenho o número
          </Button>
          <Button type="button" className={BOTAO_DO_PE} disabled={!texto.trim()} onClick={() => void copiar()}>
            Copiar
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <div tabIndex={-1} data-foco-inicial className="focus:outline-none">
          <Faixa tom="warn" titulo="Por aqui não sai agora">
            {impede.frase} {impede.onde && <LinkDoRegem onde={impede.onde} />}
          </Faixa>
        </div>
        <CampoDeTexto id={`${id}-texto`} {...DO_TEXTO} valor={texto} aoMudar={setTexto} />
        <Dica>Copie e mande ao contador hoje, do seu jeito. Quando ele devolver o número da comunicação, anote aqui.</Dica>
      </div>
    </Dialogo>
  );
}
