'use client';

import { useState } from 'react';
import { apiFiscal } from '@/lib/api-fiscalizacao';
import {
  comoDecidiu, emCentavos, faltaNoPrazo, LETRAS, oPrazoQueVai, primeiroDia, SEM_PRAZO, type CasoAberto, type ComoDecidiu, type ComoEntregou, type OPrazoNaTela, type Responde,
} from '@/lib/fiscalizacao';
import { toast } from '@/lib/toast';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { texto2 } from '@/components/ui/lista';
import { Campo, CampoDoDia, diaCabe, Escolhas, ligado } from '@/components/dados-da-loja/pecas';
import { Marca } from '@/components/financeiro/contas/pecas';
import { Janela } from '../governo/pecas';
import { CampoDaFoto, CamposDoPrazo, useEnvio, useTentativa, useUmaFoto, type DaJanela } from './pecas';

// AS JANELAS DO PAPEL (protótipo `mockups/regem-quando-o-fiscal-chega.html`, QF-14): o protocolo, a decisão, voltar atrás e descartar. O Regem não entrega, não assina e
// não paga: a pessoa anota aqui o que já fez, e tudo se desfaz.

type DoCaso = DaJanela & { g: CasoAberto; voltarPara: string };

const DeQuem = ({ g }: { g: CasoAberto }) => (
  <p className="break-words">
    <b>{g.titulo}</b>, {g.loja}.
  </p>
);

const COMO_ENTREGOU: readonly { v: ComoEntregou; rotulo: string; dica: string }[] = [
  { v: 'defesa', rotulo: 'Entreguei a defesa', dica: 'Fico esperando a decisão' },
  { v: 'multa', rotulo: 'Paguei a multa, sem defesa', dica: 'O caso encerra' },
];

/** "Anotar o protocolo": só com ele a conta para. A multa que foi paga não tem protocolo. */
export function JanelaDoProtocolo({ g, voltarPara, aoFechar, aoMudar }: DoCaso) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const foto = useUmaFoto();
  const hoje = g.agora.dia;
  const de = g.dias.chegou ?? primeiroDia(hoje);
  const [como, setComo] = useState<ComoEntregou>('defesa');
  const [numero, setNumero] = useState('');
  const [semNumero, setSemNumero] = useState(false);
  const [quem, setQuem] = useState<Responde>(g.campos.responde);
  const [dia, setDia] = useState(hoje);
  const { caixa, tentou, tentar } = useTentativa<HTMLDivElement>();
  const paga = como === 'multa';
  const faltaNumero = !paga && !semNumero && !numero.trim() ? 'Escreva o número, ou marque que não deram.' : '';
  const diaErrado = !diaCabe(dia, de, hoje);
  const erroDoNumero = tentou ? faltaNumero : '';
  const enviar = () => {
    tentar();
    if (faltaNumero || diaErrado) return;
    void envio.mandar(
      () => apiFiscal.protocolo(g.id, paga ? { versao: g.versao, como, dia } : { versao: g.versao, como, dia, quem, ...(semNumero ? { semNumero: true as const } : { numero: numero.trim() }) }, foto.arquivo),
      () => {
        toast.success(paga ? 'Guardado. O caso está encerrado.' : 'Guardado. O prazo parou de contar.');
        aoMudar();
        aoFechar();
      },
    );
  };
  return (
    <Janela titulo="Anotar o protocolo" botao="Guardar" pronto={foto.pronta} envio={envio} voltarPara={voltarPara} aoFechar={aoFechar} aoEnviar={enviar}>
      <div ref={caixa} tabIndex={-1} data-foco-inicial className="space-y-4 outline-none">
        <DeQuem g={g} />
        {g.sai === 'defesa' && <Escolhas legenda="O que você fez" opcoes={COMO_ENTREGOU} valor={como} aoMudar={setComo} />}
        {!paga && (
          <>
            <Campo id="fiscal-protocolo" rotulo="Número do protocolo" erro={erroDoNumero}>
              <Input
                id="fiscal-protocolo"
                value={numero}
                maxLength={LETRAS.protocolo}
                autoComplete="off"
                disabled={semNumero}
                onChange={(e) => setNumero(e.target.value)}
                {...ligado('fiscal-protocolo', { erro: erroDoNumero })}
              />
            </Campo>
            <Marca
              id="fiscal-sem-numero"
              marcada={semNumero}
              aoMudar={(v) => {
                setSemNumero(v);
                if (v) setNumero('');
              }}
            >
              Não me deram número
            </Marca>
            <Escolhas legenda="Quem entregou" opcoes={g.quem.map((q) => ({ v: q.responde, rotulo: q.nome }))} valor={quem} aoMudar={setQuem} />
          </>
        )}
        <CampoDoDia
          id="fiscal-entregue"
          rotulo={paga ? 'Paga em' : 'Entregue em'}
          valor={dia}
          aoMudar={setDia}
          de={de}
          ate={hoje}
          erro={diaErrado ? 'Do dia em que o papel chegou até hoje.' : undefined}
        />
        <CampoDaFoto id="fiscal-comprovante" rotulo="Foto do comprovante" dica="Se tiver. Foto ou PDF, até 5 MB." foto={foto} />
        <p className={`text-xs ${texto2}`}>{paga ? 'O Regem não paga nada: só anota o que você já pagou.' : 'Com ele a conta para. Depois eu pergunto pela decisão a cada 30 dias.'}</p>
      </div>
    </Janela>
  );
}

/** O que acontece quando o papel da decisão não diz prazo. */
const SEM_PRAZO_NOVO: Readonly<Record<'multa' | 'mais_papeis', string>> = {
  multa: 'Sem prazo para recorrer, o caso encerra.',
  mais_papeis: 'O caso volta a correr sem data. Pergunte a quem responde quanto tempo a loja tem.',
};

/** "Chegou a decisão". O prazo novo conta do dia em que o papel chegou, e é a pessoa que diz qual é. */
export function JanelaDaDecisao({ g, voltarPara, aoFechar, aoMudar }: DoCaso) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const foto = useUmaFoto();
  const hoje = g.agora.dia;
  const de = g.dias.entregue ?? primeiroDia(hoje);
  const [como, setComo] = useState<ComoDecidiu | null>(null);
  const [dia, setDia] = useState(hoje);
  const [valor, setValor] = useState('');
  const [prazo, setPrazo] = useState<OPrazoNaTela>(SEM_PRAZO);
  const { caixa, tentou, tentar } = useTentativa<HTMLDivElement>();
  const comPrazo = como === 'multa' || como === 'mais_papeis';
  const falta = comPrazo ? faltaNoPrazo(prazo, { obrigatorio: true, desde: dia }) : {};
  const diaErrado = !diaCabe(dia, de, hoje);
  const enviar = () => {
    tentar();
    if (!como || diaErrado || Object.keys(falta).length) return;
    const centavos = como === 'multa' ? emCentavos(valor) : null;
    void envio.mandar(
      () => apiFiscal.decisao(g.id, { versao: g.versao, como, dia, ...(centavos ? { valor: centavos } : {}), ...(comPrazo ? oPrazoQueVai(prazo) : {}) }, foto.arquivo),
      () => {
        toast.success(foto.arquivo ? 'Guardado, com a foto do papel.' : 'Guardado.');
        aoMudar();
        aoFechar();
      },
    );
  };
  return (
    <Janela titulo="Chegou a decisão" botao="Guardar" pronto={!!como && foto.pronta} envio={envio} voltarPara={voltarPara} aoFechar={aoFechar} aoEnviar={enviar}>
      <div ref={caixa} tabIndex={-1} data-foco-inicial className="space-y-4 outline-none">
        <DeQuem g={g} />
        <Escolhas legenda="O que decidiram" opcoes={comoDecidiu(g.sai)} valor={como} aoMudar={setComo} />
        <CampoDoDia
          id="fiscal-decidido"
          rotulo="A decisão chegou em"
          valor={dia}
          aoMudar={setDia}
          de={de}
          ate={hoje}
          erro={diaErrado ? 'Do dia da entrega até hoje.' : undefined}
        />
        {como === 'multa' && (
          <Campo id="fiscal-valor" rotulo="Valor da multa" dica="Se estiver escrito no papel.">
            <InputMoeda id="fiscal-valor" value={valor} onChange={setValor} descritoPor="fiscal-valor-dica" />
          </Campo>
        )}
        {comPrazo && <CamposDoPrazo id="fiscal-novo-prazo" prazo={prazo} aoMudar={setPrazo} erro={tentou ? falta : {}} hoje={hoje} desde={dia} semPrazo={SEM_PRAZO_NOVO[como]} />}
        <CampoDaFoto id="fiscal-decisao" rotulo="Foto do papel" dica="Se tiver. Foto ou PDF, até 5 MB." foto={foto} />
      </div>
    </Janela>
  );
}

/** Volta o último passo. A foto fica: ela é a prova do que aconteceu. */
export function JanelaDesfazer({ g, voltarPara, aoFechar, aoMudar }: DoCaso) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const enviar = () =>
    void envio.mandar(
      () => apiFiscal.desfazer(g.id, g.versao),
      () => {
        toast.success('Voltou a ficar como estava antes.');
        aoMudar();
        aoFechar();
      },
    );
  return (
    <Janela titulo="Desfazer o último passo?" botao="Desfazer" envio={envio} voltarPara={voltarPara} aoFechar={aoFechar} aoEnviar={enviar}>
      <DeQuem g={g} />
      <p>
        O que foi anotado por último deixa de valer, e o papel volta a ficar como estava antes.{g.situacao === 'espera' && ' O prazo volta a correr.'}
      </p>
      <p className={texto2}>As fotos continuam guardadas.</p>
    </Janela>
  );
}

/** O papel que veio errado sai da caixa; a visita que não aconteceu é marcada como engano. */
export function JanelaDescartar({ g, voltarPara, aoFechar, aoMudar, aoSair }: DoCaso & { aoSair: () => void }) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const visita = g.papel === 'sem_papel';
  const enviar = () =>
    void envio.mandar(
      () => apiFiscal.descartar(g.id, g.versao),
      () => {
        toast.success(visita ? 'A visita saiu da lista.' : 'O papel saiu do Regem.');
        aoMudar();
        aoSair();
      },
    );
  return (
    <Janela
      titulo={visita ? 'Esta visita foi engano?' : 'Descartar este papel?'}
      botao={visita ? 'Foi engano' : 'Descartar'}
      perigo
      envio={envio}
      voltarPara={voltarPara}
      aoFechar={aoFechar}
      aoEnviar={enviar}
    >
      <DeQuem g={g} />
      {visita ? (
        <p>Ela fica marcada como engano. O que ainda não foi feito sai da lista da loja, com as tarefas. O que já está feito fica.</p>
      ) : (
        <p>A foto sai do Regem e não volta. Descarte só o que não é papel de fiscal, ou o que veio errado.</p>
      )}
    </Janela>
  );
}
