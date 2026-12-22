'use client';

import { useId, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { texto2 } from '@/components/ui/lista';
import { cn } from '@/lib/utils';
import { DIAS_DA_SEMANA, type OpcoesDaRegra, type TipoDeRegra } from '@/lib/regras-da-escala';

// Os campos de cada tipo de regra da escala (fase E1; protótipo `mockups/regem-escala-pela-conversa.html`, a gaveta "Regra da
// escala"). O formulário manda SÓ os campos do tipo, com os nomes e os formatos que `lerRegraDaLoja` aceita (o servidor confere
// tudo de novo); trocar o tipo na criação começa os campos do novo tipo do zero.

type Params = Record<string, unknown>;
type Props = { valor: Params; aoMudar: (p: Params) => void; opcoes: OpcoesDaRegra };

export function paramsIniciais(tipo: TipoDeRegra): Params {
  switch (tipo) {
    case 'horario':
      return { funcaoIds: [], turnoId: '' };
    case 'tipo_escala':
      return { pessoas: 'todas', tipo: '5x2' };
    case 'folga_dias_proibidos':
      return { pessoas: 'todas', dias: [] };
    case 'folga_domingo_emenda':
      return { pessoas: 'todas' };
    case 'domingo_rodizio':
      return { pessoas: 'todas', aCadaSemanas: 2, desde: null };
    case 'nunca_juntas':
      return { pessoas: [], quando: 'folga' };
    case 'minimo_do_dia':
      return { funcaoIds: [], quantidade: 1, dias: [0, 1, 2, 3, 4, 5, 6], nome: null };
    case 'quem_cobre':
      return { cobre: '', coberta: '', aPartirDe: 2 };
    case 'pausas':
      return { funcaoIds: [], maximo: 1 };
    case 'dia_fechado':
      return { de: '', ate: null };
    case 'fato':
      return { colaboradorId: '', oQue: 'ferias', de: '', ate: null };
    case 'preferencia':
      return { colaboradorId: '', oQue: 'folgar_em', dias: [] };
  }
}

/** O que falta preencher, na frase que a tela mostra; nulo = pode mandar (o servidor é quem decide). */
export function faltaNaRegra(tipo: TipoDeRegra, p: Params): string | null {
  const vazia = (v: unknown) => !Array.isArray(v) || !v.length;
  const pessoas = (min: number) =>
    p.pessoas === 'todas' || (Array.isArray(p.pessoas) && p.pessoas.length >= min)
      ? null
      : min > 1
        ? `Escolha pelo menos ${min} pessoas.`
        : 'Escolha as pessoas, ou "Todas".';
  switch (tipo) {
    case 'horario':
      return vazia(p.funcaoIds) ? 'Escolha as funções.' : !p.turnoId ? 'Escolha o turno.' : null;
    case 'tipo_escala':
    case 'folga_domingo_emenda':
    case 'domingo_rodizio':
      return pessoas(1);
    case 'folga_dias_proibidos':
      return pessoas(1) ?? (vazia(p.dias) ? 'Escolha os dias sem folga.' : (p.dias as number[]).length > 5 ? 'Deixe pelo menos 2 dias da semana para as folgas.' : null);
    case 'nunca_juntas':
      return pessoas(2);
    case 'minimo_do_dia':
      return vazia(p.funcaoIds) ? 'Escolha as funções.' : vazia(p.dias) ? 'Escolha os dias da semana.' : null;
    case 'quem_cobre':
      return !p.cobre || !p.coberta ? 'Escolha as duas funções.' : p.cobre === p.coberta ? 'Escolha duas funções diferentes.' : null;
    case 'pausas':
      return vazia(p.funcaoIds) ? 'Escolha as funções.' : null;
    case 'dia_fechado':
      return !p.de ? 'Escolha o dia.' : p.ate && String(p.ate) < String(p.de) ? 'O fim vem antes do começo.' : null;
    case 'fato':
      return !p.colaboradorId ? 'Escolha a pessoa.' : !p.de ? 'Escolha o dia.' : p.ate && String(p.ate) < String(p.de) ? 'O fim vem antes do começo.' : null;
    case 'preferencia':
      return !p.colaboradorId ? 'Escolha a pessoa.' : p.oQue === 'folgar_em' && vazia(p.dias) ? 'Escolha os dias preferidos.' : null;
  }
}

const caixa =
  'inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2';

/**
 * O que a regra cita e não está mais no cadastro da loja (a pessoa saiu, a função foi excluída): continua à vista, para poder
 * desmarcar ou trocar — sem isto, salvar seria recusado por algo que a tela não mostra.
 */
const FORA_DO_CADASTRO = 'Fora do cadastro';

/** Escolher vários, em caixas de marcar que quebram a linha. */
function Varias<T extends string | number>({
  rotulo,
  itens,
  valor,
  aoMudar,
  ajuda,
}: {
  rotulo: string;
  itens: { v: T; nome: string }[];
  valor: T[];
  aoMudar: (v: T[]) => void;
  ajuda?: string;
}) {
  const id = useId();
  const [aoAbrir] = useState(valor);
  const todos = [...itens, ...aoAbrir.filter((v) => !itens.some((i) => i.v === v)).map((v) => ({ v, nome: FORA_DO_CADASTRO }))];
  return (
    <div className="space-y-1.5" role="group" aria-labelledby={id}>
      <p id={id} className="text-sm font-medium">
        {rotulo}
      </p>
      {todos.length === 0 ? (
        <p className={`text-sm ${texto2}`}>Nada para escolher ainda.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {todos.map((i) => {
            const marcada = valor.includes(i.v);
            return (
              <label key={String(i.v)} className={cn(caixa, marcada ? 'border-foreground bg-secondary font-semibold' : 'border-input bg-card')}>
                <input
                  type="checkbox"
                  className="h-4 w-4 flex-none accent-primary"
                  checked={marcada}
                  onChange={(e) => aoMudar(e.target.checked ? [...valor, i.v] : valor.filter((x) => x !== i.v))}
                />
                <span className="min-w-0 break-words">{i.nome}</span>
              </label>
            );
          })}
        </div>
      )}
      {ajuda && <p className={`text-xs ${texto2}`}>{ajuda}</p>}
    </div>
  );
}

/** Uma escolha entre poucas, em botões de rádio empilhados. */
function Uma({ rotulo, nome, opcoes, valor, aoMudar }: { rotulo: string; nome: string; opcoes: { v: string; texto: string }[]; valor: string; aoMudar: (v: string) => void }) {
  const id = useId();
  return (
    <div className="space-y-1.5" role="radiogroup" aria-labelledby={id}>
      <p id={id} className="text-sm font-medium">
        {rotulo}
      </p>
      {opcoes.map((o) => (
        <label key={o.v} className="flex min-h-9 cursor-pointer items-start gap-2 text-sm">
          <input type="radio" name={`${id}-${nome}`} className="mt-1 h-4 w-4 flex-none accent-primary" checked={valor === o.v} onChange={() => aoMudar(o.v)} />
          <span className="min-w-0">{o.texto}</span>
        </label>
      ))}
    </div>
  );
}

function Pessoas({ valor, aoMudar, opcoes }: Props) {
  const todas = valor.pessoas === 'todas';
  return (
    <div className="space-y-3">
      <Uma
        rotulo="Quem"
        nome="escopo"
        opcoes={[
          { v: 'todas', texto: 'Todas as pessoas da escala da loja' },
          { v: 'so', texto: 'Só as que eu escolher' },
        ]}
        valor={todas ? 'todas' : 'so'}
        aoMudar={(v) => aoMudar({ ...valor, pessoas: v === 'todas' ? 'todas' : [] })}
      />
      {!todas && (
        <Varias
          rotulo="Pessoas"
          itens={opcoes.pessoas.map((p) => ({ v: p.id, nome: p.nome }))}
          valor={(valor.pessoas as string[]) ?? []}
          aoMudar={(v) => aoMudar({ ...valor, pessoas: v })}
        />
      )}
    </div>
  );
}

function Numero({ rotulo, valor, min, max, aoMudar, ajuda }: { rotulo: string; valor: number; min: number; max: number; aoMudar: (n: number) => void; ajuda?: string }) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{rotulo}</Label>
      <Select id={id} value={String(valor)} onChange={(e) => aoMudar(Number(e.target.value))} className="max-w-[8rem]">
        {Array.from({ length: max - min + 1 }, (_, i) => min + i).map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </Select>
      {ajuda && <p className={`text-xs ${texto2}`}>{ajuda}</p>}
    </div>
  );
}

function Lista({ rotulo, valor, itens, aoMudar, vazio }: { rotulo: string; valor: string; itens: { v: string; nome: string }[]; aoMudar: (v: string) => void; vazio: string }) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{rotulo}</Label>
      <Select id={id} value={valor} onChange={(e) => aoMudar(e.target.value)}>
        <option value="">{vazio}</option>
        {valor && !itens.some((i) => i.v === valor) && <option value={valor}>{FORA_DO_CADASTRO}: escolha outra opção</option>}
        {itens.map((i) => (
          <option key={i.v} value={i.v}>
            {i.nome}
          </option>
        ))}
      </Select>
    </div>
  );
}

function Dias({ rotulo, valor, aoMudar, ajuda }: { rotulo: string; valor: number[]; aoMudar: (v: number[]) => void; ajuda?: string }) {
  return <Varias rotulo={rotulo} itens={DIAS_DA_SEMANA.map((d) => ({ v: d.v, nome: d.nome }))} valor={valor} aoMudar={(v) => aoMudar([...v].sort((a, b) => a - b))} ajuda={ajuda} />;
}

export function DeAte({ de, ate, aoMudar, ajuda }: { de: string; ate: string | null; aoMudar: (de: string, ate: string | null) => void; ajuda?: string }) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-de`}>De</Label>
          <Input id={`${id}-de`} type="date" value={de} onChange={(e) => aoMudar(e.target.value, ate)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-ate`}>Até</Label>
          <Input id={`${id}-ate`} type="date" value={ate ?? ''} min={de || undefined} onChange={(e) => aoMudar(de, e.target.value || null)} />
        </div>
      </div>
      {ajuda && <p className={`text-xs ${texto2}`}>{ajuda}</p>}
    </div>
  );
}

const itensDe = (l: { id: string; nome: string }[]) => l.map((x) => ({ v: x.id, nome: x.nome }));

export function CamposDaRegra({ tipo, valor, aoMudar, opcoes }: Props & { tipo: TipoDeRegra }) {
  const idNome = useId();
  const mudar = (campos: Params) => aoMudar({ ...valor, ...campos });
  const props = { valor, aoMudar, opcoes };
  const funcoes = (ajuda?: string) => (
    <Varias rotulo="Funções" itens={itensDe(opcoes.funcoes)} valor={(valor.funcaoIds as string[]) ?? []} aoMudar={(v) => mudar({ funcaoIds: v })} ajuda={ajuda} />
  );
  switch (tipo) {
    case 'horario':
      return (
        <>
          {funcoes()}
          <Lista
            rotulo="Turno"
            vazio="Escolha o turno"
            valor={String(valor.turnoId ?? '')}
            itens={opcoes.turnos.map((t) => ({ v: t.id, nome: `${t.nome} (${t.horaInicio} às ${t.horaFim})` }))}
            aoMudar={(v) => mudar({ turnoId: v })}
          />
        </>
      );
    case 'tipo_escala':
      return (
        <>
          <Pessoas {...props} />
          <Lista
            rotulo="Tipo de escala"
            vazio="Escolha o tipo"
            valor={String(valor.tipo ?? '')}
            itens={['5x2', '6x1', '5x1', '4x3', '12x36'].map((t) => ({ v: t, nome: t }))}
            aoMudar={(v) => mudar({ tipo: v })}
          />
        </>
      );
    case 'folga_dias_proibidos':
      return (
        <>
          <Dias rotulo="Dias sem folga" valor={(valor.dias as number[]) ?? []} aoMudar={(v) => mudar({ dias: v })} />
          <Pessoas {...props} />
        </>
      );
    case 'folga_domingo_emenda':
      return <Pessoas {...props} />;
    case 'domingo_rodizio':
      return (
        <>
          <Numero rotulo="Folga num domingo a cada quantas semanas" min={2} max={6} valor={Number(valor.aCadaSemanas ?? 2)} aoMudar={(n) => mudar({ aCadaSemanas: n })} />
          <CampoData rotulo="A partir de (vazio = já)" valor={(valor.desde as string | null) ?? null} aoMudar={(v) => mudar({ desde: v })} />
          <Pessoas {...props} />
        </>
      );
    case 'nunca_juntas':
      return (
        <>
          <Varias rotulo="Pessoas (2 ou mais)" itens={itensDe(opcoes.pessoas)} valor={(valor.pessoas as string[]) ?? []} aoMudar={(v) => mudar({ pessoas: v })} />
          <Uma
            rotulo="Nunca juntas"
            nome="quando"
            opcoes={[
              { v: 'folga', texto: 'De folga no mesmo dia' },
              { v: 'trabalho', texto: 'Trabalhando no mesmo dia' },
            ]}
            valor={String(valor.quando ?? 'folga')}
            aoMudar={(v) => mudar({ quando: v })}
          />
        </>
      );
    case 'minimo_do_dia':
      return (
        <>
          <div className="space-y-1.5">
            <Label htmlFor={idNome}>Nome (opcional)</Label>
            <Input
              id={idNome}
              maxLength={40}
              placeholder="Ex.: Frente"
              value={String(valor.nome ?? '')}
              onChange={(e) => mudar({ nome: e.target.value || null })}
            />
          </div>
          {funcoes('Quem tem uma destas funções conta para o mínimo.')}
          <Numero rotulo="Pelo menos quantas pessoas" min={1} max={20} valor={Number(valor.quantidade ?? 1)} aoMudar={(n) => mudar({ quantidade: n })} />
          <Dias rotulo="Em que dias" valor={(valor.dias as number[]) ?? []} aoMudar={(v) => mudar({ dias: v })} />
        </>
      );
    case 'quem_cobre':
      return (
        <>
          <Lista rotulo="Quem cobre" vazio="Escolha a função" valor={String(valor.cobre ?? '')} itens={itensDe(opcoes.funcoes)} aoMudar={(v) => mudar({ cobre: v })} />
          <Lista rotulo="Conta também como" vazio="Escolha a função" valor={String(valor.coberta ?? '')} itens={itensDe(opcoes.funcoes)} aoMudar={(v) => mudar({ coberta: v })} />
          <Numero
            rotulo="Quando houver quantas no dia"
            min={1}
            max={10}
            valor={Number(valor.aPartirDe ?? 2)}
            aoMudar={(n) => mudar({ aPartirDe: n })}
            ajuda="Com 2, a primeira fica na função dela e a segunda cobre a outra."
          />
        </>
      );
    case 'pausas':
      return (
        <>
          {funcoes()}
          <Numero rotulo="No máximo quantas em pausa ao mesmo tempo" min={1} max={20} valor={Number(valor.maximo ?? 1)} aoMudar={(n) => mudar({ maximo: n })} />
        </>
      );
    case 'dia_fechado':
      return (
        <DeAte
          de={String(valor.de ?? '')}
          ate={(valor.ate as string | null) ?? null}
          aoMudar={(de, ate) => mudar({ de, ate })}
          ajuda="Um dia só: deixe o &quot;Até&quot; vazio. Os dias especiais &quot;fechada&quot; de Delivery › Configurações › Horários já contam sozinhos."
        />
      );
    case 'fato':
      return (
        <>
          <Lista rotulo="Pessoa" vazio="Escolha a pessoa" valor={String(valor.colaboradorId ?? '')} itens={itensDe(opcoes.pessoas)} aoMudar={(v) => mudar({ colaboradorId: v })} />
          <Uma
            rotulo="O que aconteceu ou foi combinado"
            nome="fato"
            opcoes={[
              { v: 'ferias', texto: 'Férias' },
              { v: 'afastamento', texto: 'Afastamento' },
              { v: 'folgou', texto: 'Folgou (estava na escala e não veio trabalhar)' },
              { v: 'trabalhou', texto: 'Trabalhou (não estava na escala e veio)' },
            ]}
            valor={String(valor.oQue ?? 'ferias')}
            aoMudar={(v) => mudar({ oQue: v })}
          />
          <DeAte de={String(valor.de ?? '')} ate={(valor.ate as string | null) ?? null} aoMudar={(de, ate) => mudar({ de, ate })} ajuda="Um dia só: deixe o &quot;Até&quot; vazio." />
        </>
      );
    case 'preferencia':
      return (
        <>
          <Lista rotulo="Pessoa" vazio="Escolha a pessoa" valor={String(valor.colaboradorId ?? '')} itens={itensDe(opcoes.pessoas)} aoMudar={(v) => mudar({ colaboradorId: v })} />
          <Uma
            rotulo="Preferência"
            nome="preferencia"
            opcoes={[
              { v: 'folgar_em', texto: 'Folgar de preferência em certos dias' },
              { v: 'evitar_domingos_de_folga_seguidos', texto: 'Evitar dois domingos de folga seguidos' },
            ]}
            valor={String(valor.oQue ?? 'folgar_em')}
            aoMudar={(v) => mudar({ oQue: v, dias: [] })}
          />
          {valor.oQue === 'folgar_em' && <Dias rotulo="Dias preferidos" valor={(valor.dias as number[]) ?? []} aoMudar={(v) => mudar({ dias: v })} />}
        </>
      );
  }
}

export function CampoData({ rotulo, valor, aoMudar }: { rotulo: string; valor: string | null; aoMudar: (v: string | null) => void }) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{rotulo}</Label>
      <Input id={id} type="date" value={valor ?? ''} onChange={(e) => aoMudar(e.target.value || null)} className="max-w-[14rem]" />
    </div>
  );
}
