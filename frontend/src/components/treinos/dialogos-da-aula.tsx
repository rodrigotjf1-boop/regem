'use client';

import { useId, useState } from 'react';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Marca } from '@/components/financeiro/contas/pecas';
import { Carregando, useTela } from '@/components/manutencao/pecas';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { doErro, useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Dica } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FiltroSelect } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';
import type { ApiError } from '@/lib/api';
import { apiTreino } from '@/lib/api-treino-equipe';
import { corpoDaAula, faltaNaAula, formularioDaAula, LIMITES_DA_AULA, ONDE_SE_ESCREVE, passosEscritos, type AulaNaGaveta as Aula, type FormularioDaAula, type OrigemDaAula, type ProcedimentosDaLoja } from '@/lib/treino-equipe';

// OS DIÁLOGOS DE UMA AULA: mandar (com quem recebe), mudar o texto, escrever de novo, tirar e criar uma nova.

interface DaAula {
  a: Aula;
  voltarPara: string;
  aoFechar: () => void;
  aoErro: (e: ApiError) => boolean;
}

export function MandarAAula({ a, voltarPara, aoFechar, aoGravar, aoErro }: DaAula & { aoGravar: (nova: Aula) => void }) {
  const id = useId();
  const envio = useEnvio();
  const [quem, setQuem] = useState<ReadonlySet<string>>(() => new Set(a.equipe.filter((p) => p.recebe).map((p) => p.id)));
  const [novos, setNovos] = useState(a.novos);
  const [li, setLi] = useState(false);
  const mexer = (p: string, v: boolean) =>
    setQuem((antes) => {
      const agora = new Set(antes);
      if (v) agora.add(p);
      else agora.delete(p);
      return agora;
    });
  const todas = quem.size === a.equipe.length;
  const sobrou = a.sobrou.length > 0;
  const pronto = quem.size > 0 && !!a.deOndeSaiu && (!sobrou || li);
  const enviar = () => {
    if (!pronto || !a.deOndeSaiu) return;
    // Na ordem da lista: a segunda tentativa do mesmo toque leva o mesmo corpo.
    const corpo = { lojaId: a.lojaId, versao: a.versao, marca: a.deOndeSaiu.marca, pessoas: a.equipe.filter((p) => quem.has(p.id)).map((p) => p.id), novos, ...(sobrou ? { mesmoAssim: true } : {}) };
    void envio.mandar(corpo, () => apiTreino.mandar(a.id, corpo), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo={a.mandada ? 'Mandar de novo' : 'Mandar a aula'} confirmar="Mandar" pronto={pronto} largura="lg" voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <p className="break-words font-semibold">{a.nome}, 2 minutos</p>
      {a.equipe.length === 0 ? (
        <p className="break-words">Esta loja ainda não tem ninguém na equipe. Cadastre as pessoas, e a aula espera aqui.</p>
      ) : (
        <fieldset className="space-y-2">
          <legend className="mb-1 font-bold">Quem recebe</legend>
          {a.equipe.length > 2 && (
            <Button type="button" size="sm" variant="outline" onClick={() => setQuem(new Set(todas ? [] : a.equipe.map((p) => p.id)))}>
              {todas ? 'Desmarcar todas' : 'Marcar todas'}
            </Button>
          )}
          {a.equipe.map((p) => (
            <Marca key={p.id} id={`${id}-${p.id}`} marcada={quem.has(p.id)} aoMudar={(v) => mexer(p.id, v)}>
              {p.nome}
              <span className="block break-words text-xs font-normal">{[p.funcao, p.jaFez && 'já fez a de antes'].filter(Boolean).join(', ')}</span>
            </Marca>
          ))}
        </fieldset>
      )}
      <Marca id={`${id}-novos`} marcada={novos} aoMudar={setNovos}>
        Mandar também a quem entrar depois na mesma função
      </Marca>
      {sobrou && (
        <div className="space-y-2 rounded-md bg-warn/15 p-3">
          <p className="break-words">
            <b>A aula diz, e o procedimento não diz:</b> {a.sobrou.join('; ')}.
          </p>
          <Marca id={`${id}-li`} marcada={li} aoMudar={setLi}>
            Li, e é assim que a casa faz
          </Marca>
        </div>
      )}
      <Dica>Chega no Mural e em Tarefas, 5 minutos depois do começo do turno de cada um. Não custa nada.</Dica>
    </QuadroDoEnvio>
  );
}

export function MudarOTexto({ a, voltarPara, aoFechar, aoGravar, aoErro }: DaAula & { aoGravar: (nova: Aula) => void }) {
  const id = useId();
  const envio = useEnvio();
  const [f, setF] = useState<FormularioDaAula>(() => formularioDaAula(a.texto));
  const mudar = (v: Partial<FormularioDaAula>) => setF((antes) => ({ ...antes, ...v }));
  const passos = passosEscritos(f.passos);
  const falta = faltaNaAula(f);
  const passoCerto = Math.min(f.passoCerto, Math.max(0, passos.length - 1));
  const enviar = () => {
    if (falta) return;
    const corpo = { lojaId: a.lojaId, versao: a.versao, ...corpoDaAula(f) };
    void envio.mandar(corpo, () => apiTreino.mudarTexto(a.id, corpo), aoGravar, aoErro);
  };
  const campo = (chave: 'nome' | 'pergunta' | 'certa' | 'errada1' | 'errada2', rotulo: string, maximo: number, foco = false) => (
    <div className="space-y-1">
      <Label htmlFor={`${id}-${chave}`}>{rotulo}</Label>
      <Input id={`${id}-${chave}`} value={f[chave]} maxLength={maximo} autoComplete="off" onChange={(e) => mudar({ [chave]: e.target.value })} data-foco-inicial={foco || undefined} />
    </div>
  );
  return (
    <QuadroDoEnvio titulo={a.texto ? 'Mudar o texto' : 'Escrever a aula'} confirmar="Guardar" pronto={!falta} largura="lg" voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      {campo('nome', 'O nome da aula', LIMITES_DA_AULA.nome, true)}
      <div className="space-y-1">
        <Label htmlFor={`${id}-passos`}>Os passos, um por linha</Label>
        <textarea id={`${id}-passos`} rows={6} maxLength={900} value={f.passos} onChange={(e) => mudar({ passos: e.target.value })} className={AREA_DE_TEXTO} />
      </div>
      {campo('pergunta', 'A pergunta', LIMITES_DA_AULA.pergunta)}
      {campo('certa', 'A resposta certa', LIMITES_DA_AULA.resposta)}
      {campo('errada1', 'Uma errada', LIMITES_DA_AULA.resposta)}
      {campo('errada2', 'Outra errada', LIMITES_DA_AULA.resposta)}
      {passos.length > 1 && (
        <div className="space-y-1">
          <Label htmlFor={`${id}-passo`}>O passo que responde a pergunta</Label>
          <Select id={`${id}-passo`} value={String(passoCerto)} onChange={(e) => mudar({ passoCerto: Number(e.target.value) })}>
            {passos.map((p, i) => (
              <option key={i} value={i}>
                {i + 1}. {p}
              </option>
            ))}
          </Select>
        </div>
      )}
      <p className="break-words font-semibold" aria-live="polite">
        {falta}
      </p>
      <Dica>Se o jeito de fazer mudou, mude também o procedimento &ldquo;{a.procedimento}&rdquo;.</Dica>
    </QuadroDoEnvio>
  );
}

export function EscreverDeNovo({ voltarPara, aoFechar, aoEscrever }: { voltarPara: string; aoFechar: () => void; aoEscrever: () => void }) {
  return (
    <Dialogo
      titulo="Escrever de novo"
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" data-foco-inicial onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" className={BOTAO_DO_PE} onClick={aoEscrever}>
            Escrever de novo
          </Button>
        </>
      }
    >
      <p className="break-words text-sm">Eu escrevo outra, com o procedimento de agora. O texto que está aqui se perde.</p>
    </Dialogo>
  );
}

export function TirarAAula({ a, voltarPara, aoFechar, aoGravar, aoErro }: DaAula & { aoGravar: () => void }) {
  const envio = useEnvio();
  const corpo = { lojaId: a.lojaId, versao: a.versao };
  return (
    <QuadroDoEnvio titulo="Tirar a aula" confirmar="Tirar" pronto perigo voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={() => void envio.mandar(corpo, () => apiTreino.tirar(a.id, corpo), aoGravar, aoErro)}>
      <p className="break-words">
        <b>{a.nome}</b> para de chegar à equipe. Quem já fez continua anotado, e o procedimento não muda.
      </p>
    </QuadroDoEnvio>
  );
}

type Procedimento = ProcedimentosDaLoja['procedimentos'][number];
const chaveDe = (p: Pick<Procedimento, 'origem' | 'id'>): string => `${p.origem}:${p.id}`;
const ORIGENS: readonly OrigemDaAula[] = ['cozinha', 'documento', 'guia'];

/** Uma aula por procedimento, em cada loja. A que já existe abre no lugar de nascer outra. */
export function NovaAula({
  lojas,
  lojaInicial,
  voltarPara,
  aoFechar,
  aoCriar,
  aoAbrir,
}: {
  lojas: readonly { id: string; nome: string }[];
  lojaInicial: string;
  voltarPara: string;
  aoFechar: () => void;
  aoCriar: (a: Aula) => void;
  aoAbrir: (id: string, lojaId: string) => void;
}) {
  const id = useId();
  const [loja, setLoja] = useState(lojas.some((l) => l.id === lojaInicial) ? lojaInicial : lojas[0].id);
  return (
    <DaLoja
      key={loja}
      id={id}
      loja={loja}
      seletor={lojas.length > 1 ? <FiltroSelect id={`${id}-loja`} rotulo="Loja" opcoes={lojas.map((l) => ({ v: l.id, rotulo: l.nome }))} valor={loja} aoMudar={setLoja} /> : null}
      voltarPara={voltarPara}
      aoFechar={aoFechar}
      aoCriar={aoCriar}
      aoAbrir={aoAbrir}
    />
  );
}

function DaLoja({
  id,
  loja,
  seletor,
  voltarPara,
  aoFechar,
  aoCriar,
  aoAbrir,
}: {
  id: string;
  loja: string;
  seletor: React.ReactNode;
  voltarPara: string;
  aoFechar: () => void;
  aoCriar: (a: Aula) => void;
  aoAbrir: (id: string, lojaId: string) => void;
}) {
  const envio = useEnvio();
  const { l, carregar } = useTela(() => apiTreino.procedimentos(loja), 0, 'Não consegui ler os procedimentos agora.');
  const [escolhido, setEscolhido] = useState('');
  const todos = l.tipo === 'ok' ? l.v.procedimentos : [];
  const p = todos.find((x) => chaveDe(x) === escolhido);
  const enviar = () => {
    if (!p) return;
    if (p.aulaId) return aoAbrir(p.aulaId, loja);
    const corpo = { lojaId: loja, origem: p.origem, procedimentoId: p.id };
    void envio.mandar(corpo, (chave) => apiTreino.nova({ ...corpo, id: chave }), aoCriar, (e) => {
      const outra = e.code === 'JA_TEM_AULA' ? doErro<{ aulaId: string }>(e).aulaId : undefined;
      if (outra) aoAbrir(outra, loja);
      else if (e.code === 'PROCEDIMENTO_NAO_ENCONTRADO') carregar();
      return !!outra;
    });
  };
  return (
    <QuadroDoEnvio titulo="Nova aula" confirmar={p?.aulaId ? 'Abrir a que existe' : 'Continuar'} pronto={!!p} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      {seletor}
      {l.tipo === 'lendo' && <Carregando texto="Lendo os procedimentos" linhas={2} />}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {l.tipo === 'ok' &&
        (todos.length === 0 ? (
          <p className="break-words">Nenhum procedimento publicado nesta loja. Escreva o primeiro em &ldquo;Checklists e documentos&rdquo;, e a aula sai dele.</p>
        ) : (
          <div className="space-y-1">
            <Label htmlFor={`${id}-procedimento`}>De qual procedimento</Label>
            <Select id={`${id}-procedimento`} value={escolhido} onChange={(e) => setEscolhido(e.target.value)} data-foco-inicial>
              <option value="">Escolha o procedimento</option>
              {ORIGENS.map((o) => {
                const daqui = todos.filter((x) => x.origem === o);
                return (
                  daqui.length > 0 && (
                    <optgroup key={o} label={ONDE_SE_ESCREVE[o].nome}>
                      {daqui.map((x) => (
                        <option key={chaveDe(x)} value={chaveDe(x)}>
                          {x.aulaId ? `${x.nome} (já tem aula)` : x.nome}
                        </option>
                      ))}
                    </optgroup>
                  )
                );
              })}
            </Select>
          </div>
        ))}
      <Dica>A aula diz só o que o procedimento diz. Você lê, muda se quiser, e só então ela vai à equipe.</Dica>
    </QuadroDoEnvio>
  );
}
