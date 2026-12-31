'use client';

import { useState } from 'react';
import { apiCancelamentos } from '@/lib/api-cancelamentos';
import { diaServe, type GavetaDoCancelamento, type MotivoDito } from '@/lib/cancelamentos-para-contestar';
import { Quadro } from '@/components/conciliacao/quadro';
import { Escolha } from '@/components/cozinha/pecas';
import { AREA_DE_TEXTO } from '@/components/financeiro/contas/pecas';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import type { EnvioDoPasso } from './gaveta-do-cancelamento';

// O QUE A PESSOA DIZ DE CADA CANCELAMENTO, depois de fazer no Portal ou no aplicativo: aqui só se guarda. O servidor confere de novo o dia, o prazo
// e a versão que ela viu.

/** Para onde o foco vai quando o botão que abriu já saiu da gaveta. */
const ID_DO_TITULO = 'cancelamentos-titulo';
const PROTOCOLO_MAX = 60;
const RESPOSTA_MOTIVO_MAX = 300;

type DoDialogo = { g: GavetaDoCancelamento; envio: EnvioDoPasso; aoFechar: () => void };
const app = (g: GavetaDoCancelamento): string => (g.canal === '99food' ? 'a 99' : 'o iFood');

function ODia({ id, rotulo, valor, aoMudar, de, ate }: { id: string; rotulo: string; valor: string; aoMudar: (v: string) => void; de: string; ate: string }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{rotulo}</Label>
      <Input id={id} type="date" min={de} max={ate} value={valor} onChange={(e) => aoMudar(e.target.value)} />
    </div>
  );
}

export function JaContestei({ g, envio, aoFechar }: DoDialogo) {
  const [dia, setDia] = useState(g.contestarAte);
  const [protocolo, setProtocolo] = useState('');
  const pronto = diaServe(dia, g.contestarDe, g.contestarAte);
  const mandar = async () => {
    if (pronto && (await envio.mandar(() => apiCancelamentos.contestei(g.id, { dia, protocolo, versao: g.versao })))) aoFechar();
  };
  return (
    <Quadro titulo={`Contestei o ${g.numero}`} botao="Guardar" pronto={pronto} envio={envio} aoFechar={aoFechar} aoEnviar={() => void mandar()} voltarPara={ID_DO_TITULO}>
      <ODia id="cancelamento-contestei-em" rotulo="Contestei em" valor={dia} aoMudar={setDia} de={g.contestarDe} ate={g.contestarAte} />
      <div className="space-y-1">
        <Label htmlFor="cancelamento-protocolo">Número do protocolo, se tiver</Label>
        <Input id="cancelamento-protocolo" value={protocolo} maxLength={PROTOCOLO_MAX} autoComplete="off" onChange={(e) => setProtocolo(e.target.value)} />
      </div>
      <p className={`break-words ${texto2}`}>{g.aoContestar}</p>
    </Quadro>
  );
}

export function DeixarParaLa({ g, envio, aoFechar }: DoDialogo) {
  const mandar = async () => {
    if (await envio.mandar(() => apiCancelamentos.largar(g.id, g.versao))) aoFechar();
  };
  return (
    <Quadro titulo={`Deixar o ${g.numero} para lá?`} botao="Deixar para lá" pronto envio={envio} aoFechar={aoFechar} aoEnviar={() => void mandar()} voltarPara={ID_DO_TITULO}>
      <p className="break-words">{g.aoLargar}</p>
    </Quadro>
  );
}

/** O aviso do aplicativo não traz o porquê: quem olhou conta. */
export function OQueOAplicativoDiz({ g, envio, aoFechar }: DoDialogo) {
  const [motivo, setMotivo] = useState<MotivoDito | null>(null);
  const mandar = async () => {
    if (motivo && (await envio.mandar(() => apiCancelamentos.motivo(g.id, motivo, g.versao)))) aoFechar();
  };
  return (
    <Quadro titulo={`O motivo do ${g.numero}`} botao="Guardar" pronto={!!motivo} envio={envio} aoFechar={aoFechar} aoEnviar={() => void mandar()} voltarPara={ID_DO_TITULO}>
      <Escolha rotulo={`O que ${app(g)} diz?`} valor={motivo} aoMudar={setMotivo} opcoes={g.motivos.map((m) => ({ id: m.motivo, nome: m.nome }))} />
    </Quadro>
  );
}

export function OAplicativoRespondeu({ g, envio, aoFechar }: DoDialogo) {
  const [resposta, setResposta] = useState<'aceitou' | 'nao_aceitou' | null>(null);
  const [motivo, setMotivo] = useState('');
  const mandar = async () => {
    if (resposta && (await envio.mandar(() => apiCancelamentos.respondeu(g.id, { resposta, motivo, versao: g.versao })))) aoFechar();
  };
  return (
    <Quadro titulo={`O que ${app(g)} respondeu?`} botao="Guardar" pronto={!!resposta} envio={envio} aoFechar={aoFechar} aoEnviar={() => void mandar()} voltarPara={ID_DO_TITULO}>
      <Escolha
        rotulo="A resposta"
        valor={resposta}
        aoMudar={setResposta}
        opcoes={[
          { id: 'aceitou', nome: 'Aceitou', texto: g.aoAceitar },
          { id: 'nao_aceitou', nome: 'Não aceitou', texto: 'Guardo o motivo, para as próximas.' },
        ]}
      />
      {resposta === 'nao_aceitou' && (
        <div className="space-y-1">
          <Label htmlFor="cancelamento-resposta-motivo">O motivo, se {app(g)} disse</Label>
          <textarea id="cancelamento-resposta-motivo" rows={3} maxLength={RESPOSTA_MOTIVO_MAX} value={motivo} onChange={(e) => setMotivo(e.target.value)} className={AREA_DE_TEXTO} />
        </div>
      )}
    </Quadro>
  );
}

export function ODinheiroVoltou({ g, envio, aoFechar }: DoDialogo) {
  const [dia, setDia] = useState(g.hoje);
  const pronto = diaServe(dia, g.contestarDe, g.hoje);
  const mandar = async () => {
    if (pronto && (await envio.mandar(() => apiCancelamentos.voltou(g.id, { dia, versao: g.versao })))) aoFechar();
  };
  return (
    <Quadro titulo={`O dinheiro do ${g.numero} voltou`} botao="Guardar" pronto={pronto} envio={envio} aoFechar={aoFechar} aoEnviar={() => void mandar()} voltarPara={ID_DO_TITULO}>
      <ODia id="cancelamento-voltou-em" rotulo="Voltou em" valor={dia} aoMudar={setDia} de={g.contestarDe} ate={g.hoje} />
      <p className={`break-words ${texto2}`}>Entra na conta dos 90 dias.</p>
    </Quadro>
  );
}
