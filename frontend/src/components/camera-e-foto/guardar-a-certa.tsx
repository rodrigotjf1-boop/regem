'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { CampoDaFoto, Carregando, useFoto } from '@/components/manutencao/pecas';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Dica } from '@/components/seguranca-alimentos/pecas';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import type { ApiError } from '@/lib/api';
import { apiFotos } from '@/lib/api-padrao-por-foto';
import { faltaNaCerta, LIMITES_DA_CERTA, pontosEscritos, quantasTarefas, TIPOS_DA_FOTO, type FeitoNasFotos, type FotoCerta, type LojaDasFotos, type TipoDaFoto } from '@/lib/padrao-por-foto';
import { CamposDosPontos, camposDosPontos } from './campos-da-certa';
import { Campo, Escolhas, FotoComLegenda } from './pecas';

// A FOTO CERTA DA CASA (OL-9): a primeira de uma tarefa, a troca da que vale e a cópia para outra loja. É da tarefa daquela loja, com até 5 pontos.

const NAO_LI = 'Não consegui ler as tarefas desta loja agora.';

type DoQuadro = { voltarPara: string; aoFechar: () => void; aoGravar: (r: FeitoNasFotos) => void; aoErro: (e: ApiError) => boolean };

/** `certa`: a que se troca. Sem ela, a pessoa escolhe a loja e a tarefa. */
export function GuardarACerta({ lojas, lojaInicial, certa, voltarPara, aoFechar, aoGravar, aoErro }: DoQuadro & { lojas: readonly LojaDasFotos[]; lojaInicial: string; certa: FotoCerta | null }) {
  const id = useId();
  const envio = useEnvio();
  const [lojaId, setLojaId] = useState(certa?.lojaId ?? lojaInicial);
  const [tarefa, setTarefa] = useState<{ id: string; versao: number }>(certa ? { id: certa.tarefaId, versao: certa.versao } : { id: '', versao: 0 });
  const [nome, setNome] = useState(certa?.nome ?? '');
  const [tipo, setTipo] = useState<TipoDaFoto>(certa?.tipo ?? 'prato');
  const [ref, setRef] = useState('');
  const [pontos, setPontos] = useState(() => camposDosPontos(certa?.pontos ?? []));
  const f = useFoto<{ url: string }>({ mandar: apiFotos.subirFoto, aoChegar: (r) => setRef(r.url), semFoto: 'Tente de novo daqui a pouco.' });
  // Trocar pode ser só um ponto: sem foto nova, vale a que já está.
  const foto = ref || (f.foto ? '' : (certa?.url ?? ''));
  const falta = faltaNaCerta({ tarefaId: tarefa.id, nome, foto, pontos });
  const enviar = () => {
    if (falta) return;
    const corpo = { lojaId, tarefaId: tarefa.id, nome: nome.trim(), tipo, fotoRef: foto, pontos: pontosEscritos(pontos), versao: tarefa.versao };
    void envio.mandar(corpo, (pedido) => apiFotos.guardarCerta({ ...corpo, id: pedido }), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo={certa ? 'Trocar a foto certa' : 'A foto certa'} confirmar="Salvar" pronto={!falta && !f.foto?.indo} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      {certa ? (
        <p className="break-words">
          {certa.tarefa}, {certa.loja}.
        </p>
      ) : (
        <>
          {lojas.length > 1 && (
            <Campo id={`${id}-loja`} rotulo="Loja">
              <Select
                id={`${id}-loja`}
                value={lojaId}
                data-foco-inicial
                onChange={(e) => {
                  setLojaId(e.target.value);
                  setTarefa({ id: '', versao: 0 });
                }}
              >
                {lojas.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.nome}
                  </option>
                ))}
              </Select>
            </Campo>
          )}
          <EscolherTarefa key={lojaId} id={`${id}-tarefa`} lojaId={lojaId} valor={tarefa.id} aoMudar={setTarefa} />
        </>
      )}
      <Campo id={`${id}-nome`} rotulo="O que é">
        <Input id={`${id}-nome`} value={nome} maxLength={LIMITES_DA_CERTA.nome} placeholder="Exemplo: X-salada" autoComplete="off" data-foco-inicial={!!certa || undefined} onChange={(e) => setNome(e.target.value)} />
      </Campo>
      <Campo id={`${id}-tipo`} rotulo="Tipo" ajuda="Quando as fotos do mês estão acabando, prato e vitrine vêm primeiro.">
        <Select id={`${id}-tipo`} value={tipo} onChange={(e) => setTipo(e.target.value as TipoDaFoto)} aria-describedby={`${id}-tipo-ajuda`}>
          {TIPOS_DA_FOTO.map((t) => (
            <option key={t.v} value={t.v}>
              {t.rotulo}
            </option>
          ))}
        </Select>
      </Campo>
      {certa && !f.foto && (
        <div className="max-w-48">
          <FotoComLegenda url={certa.url} legenda={`A certa, de ${certa.desde}`} />
        </div>
      )}
      <CampoDaFoto
        f={f}
        rotulo={certa ? 'Tirar outra foto' : 'Tirar a foto'}
        indo="Enviando a foto…"
        dito="A foto chegou. Falta salvar."
        dica={certa ? 'Sem foto nova, vale a que está aqui.' : 'Do jeito que você quer que saia. Sem gente na foto.'}
        aoTirar={() => setRef('')}
      />
      <CamposDosPontos pontos={pontos} aoMudar={setPontos} />
      {certa && <Dica>As fotos de antes continuam comparadas com a certa da época.</Dica>}
    </QuadroDoEnvio>
  );
}

/** As tarefas da loja, uma por título. A que já tem foto certa diz isso: salvar troca a dela. */
function EscolherTarefa({ id, lojaId, valor, aoMudar, foco = false }: { id: string; lojaId: string; valor: string; aoMudar: (t: { id: string; versao: number }) => void; foco?: boolean }) {
  const { l, carregar } = useLeitura(() => apiFotos.tarefas(lojaId), 0, NAO_LI);
  if (l.tipo === 'lendo') return <Carregando texto="Lendo as tarefas" linhas={1} />;
  if (l.tipo === 'erro') return <Falhou msg={l.msg} tentar={carregar} />;
  if (!l.v.length) return <p className="break-words rounded-md bg-secondary px-3 py-2">Esta loja ainda não tem tarefa. Crie uma em Tarefas, e a foto dela entra aqui.</p>;
  return (
    <Campo id={id} rotulo="De qual tarefa" ajuda="A foto que chega nesta tarefa é comparada com a certa.">
      <Select id={id} value={valor} data-foco-inicial={foco || undefined} aria-describedby={`${id}-ajuda`} onChange={(e) => aoMudar({ id: e.target.value, versao: l.v.find((t) => t.id === e.target.value)?.versao ?? 0 })}>
        <option value="">Selecione…</option>
        {l.v.map((t) => (
          <option key={t.id} value={t.id}>
            {quantasTarefas(t)}
          </option>
        ))}
      </Select>
    </Campo>
  );
}

export function CopiarACerta({ certa, lojas, voltarPara, aoFechar, aoGravar, aoErro }: DoQuadro & { certa: FotoCerta; lojas: readonly LojaDasFotos[] }) {
  const id = useId();
  const envio = useEnvio();
  const outras = lojas.filter((l) => l.id !== certa.lojaId);
  const [lojaId, setLojaId] = useState(outras[0]?.id ?? '');
  const [tarefa, setTarefa] = useState<{ id: string; versao: number }>({ id: '', versao: 0 });
  const enviar = () => {
    if (!tarefa.id) return;
    const corpo = { lojaId: certa.lojaId, paraLojaId: lojaId, paraTarefaId: tarefa.id, versao: tarefa.versao };
    void envio.mandar(corpo, (pedido) => apiFotos.copiarCerta(certa.id, { ...corpo, id: pedido }), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo="Copiar para outra loja" confirmar="Copiar" pronto={!!tarefa.id} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <p className="break-words">
        {certa.nome}, de {certa.loja}.
      </p>
      <Campo id={`${id}-loja`} rotulo="Para qual loja">
        <Select
          id={`${id}-loja`}
          value={lojaId}
          data-foco-inicial
          onChange={(e) => {
            setLojaId(e.target.value);
            setTarefa({ id: '', versao: 0 });
          }}
        >
          {outras.map((l) => (
            <option key={l.id} value={l.id}>
              {l.nome}
            </option>
          ))}
        </Select>
      </Campo>
      {lojaId && <EscolherTarefa key={lojaId} id={`${id}-tarefa`} lojaId={lojaId} valor={tarefa.id} aoMudar={setTarefa} />}
      <Dica>Vai a mesma foto, com os mesmos pontos. Depois, cada loja muda a sua.</Dica>
    </QuadroDoEnvio>
  );
}

export function PararDeConferir({ certa, voltarPara, aoFechar, aoGravar, aoErro }: DoQuadro & { certa: FotoCerta }) {
  const envio = useEnvio();
  const corpo = { lojaId: certa.lojaId };
  return (
    <QuadroDoEnvio
      titulo="Parar de conferir"
      confirmar="Parar"
      pronto
      perigo
      voltarPara={voltarPara}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() => void envio.mandar({ certa: certa.id }, () => apiFotos.tirarCerta(certa.id, corpo), aoGravar, aoErro)}
    >
      <p className="break-words" tabIndex={-1} data-foco-inicial>
        As próximas fotos de &ldquo;{certa.nome}&rdquo;, {certa.loja}, não são mais comparadas. As já conferidas ficam aqui até 30 dias.
      </p>
    </QuadroDoEnvio>
  );
}

/** Mandar a certa e pedir outra, para a tela da cozinha e para as tarefas. */
export function MandarACerta({ certa, faltam, antesDoTurno, voltarPara, aoFechar, aoGravar, aoErro }: DoQuadro & { certa: FotoCerta; faltam: readonly number[]; antesDoTurno: string | null }) {
  const envio = useEnvio();
  const [quando, setQuando] = useState<'agora' | 'turno'>(antesDoTurno ? 'turno' : 'agora');
  const semTurno = useCallback(() => setQuando('agora'), []);
  // A escala pode ter mudado enquanto o quadro estava aberto.
  useEffect(() => {
    if (!antesDoTurno) semTurno();
  }, [antesDoTurno, semTurno]);
  const enviar = () => {
    const corpo = { lojaId: certa.lojaId, quando, pontos: [...faltam] };
    void envio.mandar({ ...corpo, certa: certa.id }, (pedido) => apiFotos.mandarCerta(certa.id, { ...corpo, id: pedido }), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo="Mandar a foto certa" confirmar="Mandar" pronto={faltam.length > 0} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <div className="max-w-48">
        <FotoComLegenda url={certa.url} legenda={`${certa.nome}, a certa`} />
      </div>
      <div>
        <p className="font-bold">O que conferir</p>
        <ul className="list-disc space-y-1 pl-5">
          {faltam.map((i) => (
            <li key={i} className="break-words">
              {certa.pontos[i]}
            </li>
          ))}
        </ul>
      </div>
      <Escolhas
        rotulo="Quando aparece na tela da cozinha"
        foco
        opcoes={[...(antesDoTurno ? [{ v: 'turno' as const, rotulo: 'Antes do próximo turno', ajuda: `${antesDoTurno.charAt(0).toUpperCase()}${antesDoTurno.slice(1)}.` }] : []), { v: 'agora' as const, rotulo: 'Agora' }]}
        valor={quando}
        aoMudar={setQuando}
      />
      {!antesDoTurno && <Dica>Ninguém está na Escala até amanhã: por isso, só dá para mandar agora.</Dica>}
      <Dica>Não digo de quem eram as fotos.</Dica>
    </QuadroDoEnvio>
  );
}
