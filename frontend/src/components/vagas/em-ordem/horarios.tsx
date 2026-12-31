'use client';

import { useState } from 'react';
import { apiVagasEmOrdem } from '@/lib/api-vagas-em-ordem';

import { DIAS_A_FRENTE, MAIS_HORARIOS_POR_VEZ, MINUTOS_DA_CONVERSA, horaValida, maisDias, type HorarioNaTela } from '@/lib/vagas-em-ordem';
import { toast } from '@/lib/toast';
import { Dica, Quadro } from '@/components/marketing/teto/pecas';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FiltroSelect } from '@/components/ui/lista';
import { useEnvioDasVagas } from './pecas';

// OS HORÁRIOS DE ENTREVISTA: abrir de meia em meia hora, e tirar o que ninguém escolheu.

export function AbrirHorarios({ loja, hoje, aoFechar, aoFeito, aoReler, voltarPara }: {
  loja: { id: string; nome: string };
  hoje: string;
  aoFechar: () => void;
  aoFeito: () => void;
  aoReler: () => void;
  voltarPara: string;
}) {
  const [dia, setDia] = useState(() => maisDias(hoje, 1));
  const [aPartir, setAPartir] = useState('14:00');
  const [quantas, setQuantas] = useState('2');
  const envio = useEnvioDasVagas({ aoReler });
  const ate = maisDias(hoje, DIAS_A_FRENTE);
  const pronto = /^\d{4}-\d{2}-\d{2}$/.test(dia) && dia >= hoje && dia <= ate && horaValida(aPartir);
  const abrir = () => {
    if (!pronto) return;
    void envio.mandar(
      () => apiVagasEmOrdem.abrirHorarios({ lojaId: loja.id, dia, aPartir, quantas: Number(quantas) }),
      ({ abertos, jaHavia }) => {
        if (!abertos) toast.info(jaHavia === 1 ? 'Este horário já estava aberto.' : 'Estes horários já estavam abertos.', 6000);
        else toast.success(abertos === 1 ? 'Aberto. Entra nos próximos convites.' : 'Abertos. Entram nos próximos convites.', 6000);
        aoFeito();
      },
      { falha: 'Não consegui abrir os horários agora.', semResposta: 'Toque de novo: o que já abriu não abre duas vezes.' },
    );
  };
  return (
    <Quadro titulo="Abrir mais horários" botao="Abrir" pronto={pronto} envio={envio} aoFechar={aoFechar} aoMandar={abrir} voltarPara={voltarPara} focoNoCampo>
      <p className="break-words">Na {loja.nome}.</p>
      <div className="space-y-1">
        <Label htmlFor="horarios-dia">O dia</Label>
        <Input id="horarios-dia" type="date" min={hoje} max={ate} value={dia} onChange={(e) => setDia(e.target.value)} data-foco-inicial />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="min-w-0 space-y-1">
          <Label htmlFor="horarios-das">A partir das</Label>
          <Input id="horarios-das" type="time" value={aPartir} onChange={(e) => setAPartir(e.target.value)} />
        </div>
        <FiltroSelect
          id="horarios-quantas" rotulo="Quantas conversas" valor={quantas} aoMudar={setQuantas}
          opcoes={Array.from({ length: MAIS_HORARIOS_POR_VEZ }, (_, i) => String(i + 1))}
        />
      </div>
      <Dica>Cada conversa tem {MINUTOS_DA_CONVERSA} minutos.</Dica>
    </Quadro>
  );
}

export function TirarHorario({ horario, aoFechar, aoFeito, aoReler, voltarPara }: { horario: HorarioNaTela; aoFechar: () => void; aoFeito: () => void; aoReler: () => void; voltarPara: string }) {
  const envio = useEnvioDasVagas({ aoReler });
  const tirar = () =>
    void envio.mandar(
      () => apiVagasEmOrdem.tirarHorario(horario.id),
      () => {
        toast.success('Tirado.');
        aoFeito();
      },
      { falha: 'Não consegui tirar o horário agora.', semResposta: 'Feche e abra de novo para ver se saiu.' },
    );
  return (
    <Quadro titulo="Tirar este horário" botao="Tirar" pronto envio={envio} aoFechar={aoFechar} aoMandar={tirar} voltarPara={voltarPara}>
      <p className="break-words first-letter:uppercase">{horario.escrito}.</p>
      <Dica>Ninguém escolheu este horário. Ele some dos convites que já saíram.</Dica>
    </Quadro>
  );
}

