'use client';

import { useId, useState } from 'react';
import { MarcarAlergenos } from '@/components/alergenos/marcar-alergenos';
import { PerguntaDoAlcool } from '@/components/alergenos/pergunta-do-alcool';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';
import { handleApiError } from '@/lib/api';
import { apiAlimentos } from '@/lib/api-alimentos';
import {
  conferenciaDoInsumo,
  corpoDoRotulo,
  diferencasDaFoto,
  formularioComALeitura,
  formularioDoRotulo,
  linhaDoInsumo,
  porQueConferir,
  reverOsAlergenos,
  type AlvoDoRotulo,
} from '@/lib/avisos-ao-cliente';
import { toast } from '@/lib/toast';
import { FotosDoRotulo, useFotosDoRotulo } from './fotos-do-rotulo';
import { useAberto } from './pecas-dos-avisos';

// CONFERIR O RÓTULO DE UM INSUMO, sem sair de Avisos ao cliente (protótipo `mockups/regem-seguranca-dos-alimentos.html`, SA-8). A foto é
// opcional e só preenche. O álcool se responde sozinho; os alérgenos pedem o "Conferi o rótulo". A resposta fica no insumo, e vale para
// todos os pratos que levam ele.

/** O que a foto e a marcação dizem de diferente: a pessoa olha de novo antes de conferir. */
export function DiferencasDaFoto({ linhas }: { linhas: readonly string[] }) {
  if (!linhas.length) return null;
  return (
    <Faixa tom="aviso" titulo="Olhe de novo no rótulo" aoVivo>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {linhas.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </Faixa>
  );
}

export function ConferirRotulo({
  alvos,
  inicio,
  aoGuardar,
  aoFechar,
  voltarPara,
}: {
  /** Os insumos do prato com algo em aberto. */
  alvos: readonly AlvoDoRotulo[];
  inicio: string;
  aoGuardar: () => void;
  aoFechar: () => void;
  /** Para onde vai o foco quando o botão tocado some com a resposta. */
  voltarPara: string;
}) {
  const campo = useId();
  const idDaDica = useId();
  const aberto = useAberto();
  const [alvo, setAlvo] = useState(() => alvos.find((a) => a.itemId === inicio) ?? alvos[0]);
  const [f, setF] = useState(() => formularioDoRotulo(alvo));
  const [guardando, setGuardando] = useState(false);
  const [erro, setErro] = useState('');
  const fotos = useFotosDoRotulo((l) => setF((a) => formularioComALeitura(alvo, a, l)));
  const { corpo, dica } = corpoDoRotulo(alvo, f);

  const trocarDeInsumo = (itemId: string) => {
    const novo = alvos.find((a) => a.itemId === itemId);
    if (!novo) return;
    fotos.limpar();
    setAlvo(novo);
    setF(formularioDoRotulo(novo));
    setErro('');
  };
  const guardar = async () => {
    if (!corpo || guardando) return;
    setGuardando(true);
    setErro('');
    try {
      await apiAlimentos.conferirInsumo(alvo.itemId, corpo);
      toast.success(corpo.alergenos ? `Rótulo conferido: ${alvo.nome}.` : `Resposta guardada: ${alvo.nome}.`);
      aoGuardar();
      if (aberto.current) aoFechar();
    } catch (e) {
      const motivo = handleApiError(e, 'Não consegui guardar agora. Tente de novo.');
      if (aberto.current) setErro(motivo);
      else toast.error(motivo, 9000);
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialogo
      titulo="Conferir o rótulo"
      aoFechar={aoFechar}
      fecharNoFundo={false}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" className={BOTAO_DO_PE} aria-describedby={idDaDica} disabled={!corpo || guardando || fotos.lendo} onClick={() => void guardar()}>
            {guardando ? 'Guardando…' : 'Guardar'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {alvos.length > 1 && (
          <div className="space-y-1.5">
            <Label htmlFor={campo}>De qual insumo?</Label>
            <Select id={campo} value={alvo.itemId} disabled={guardando} onChange={(e) => trocarDeInsumo(e.target.value)}>
              {alvos.map((a) => (
                <option key={a.itemId} value={a.itemId}>
                  {a.nome}
                </option>
              ))}
            </Select>
          </div>
        )}
        <p className="break-words">
          <b>{alvo.nome}</b>. {porQueConferir(alvo)}
        </p>
        <FotosDoRotulo f={fotos} />
        <DiferencasDaFoto linhas={diferencasDaFoto(f, fotos.lidas)} />
        <PerguntaDoAlcool valor={f.alcool} aoMudar={(alcool) => setF((a) => ({ ...a, alcool }))} />
        {f.marcacao ? (
          <MarcarAlergenos key={alvo.itemId} modo="insumo" valor={f.marcacao} aoMudar={(marcacao) => setF((a) => ({ ...a, marcacao }))} />
        ) : (
          alvo.marcacao && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border pt-4">
              <p className="min-w-0 flex-1 basis-56 break-words">
                {[conferenciaDoInsumo(alvo), linhaDoInsumo({ ...alvo, respondeDoAlcool: false })].filter(Boolean).join(' ')}
              </p>
              <Button type="button" size="sm" variant="outline" onClick={() => setF((a) => reverOsAlergenos(alvo, a))}>
                Rever os alérgenos
              </Button>
            </div>
          )
        )}
        <p id={idDaDica} className={`break-words ${texto2}`}>
          {fotos.lendo ? 'Espero a leitura da foto terminar.' : dica}
        </p>
        {erro && (
          <Faixa tom="critico" aoVivo>
            {erro}
          </Faixa>
        )}
      </div>
    </Dialogo>
  );
}
