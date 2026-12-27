'use client';

import { useState } from 'react';
import { apiPrazos } from '@/lib/api-prazos-pessoas';
import {
  campoDosCentavos,
  CONTRATOS,
  corpoDaPessoa,
  diaBr,
  NOME_DO_CAMPO,
  NOME_DO_CONTRATO,
  plural,
  reais,
  type CampoDito,
  type Contrato,
  type DadosDeTodos,
  type Origem,
  type PessoaNaTela,
  type Rascunho,
} from '@/lib/prazos-pessoas';
import { toast } from '@/lib/toast';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Marca } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Label } from '@/components/ui/label';
import { FiltroBusca, semAcento, SituacoesContadas, texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { ForaDaListaDosPrazos } from './fora-da-lista';
import { Faixa, SeloDoPrazo, TopoDeDentro } from './pecas';
import { GavetaDaPlanilha } from './planilha';
import { doErro, useEnvio } from './use-envio';

// OS TRÊS DADOS DE CADA PESSOA (DP-2): o dia em que entrou, o contrato e o salário, mais as últimas férias quando elas fazem falta. Na
// primeira vez é a própria tela de Prazos; depois, "Completar os dados". Dá para gravar pela metade. O salário só existe para o presidente:
// para o gerente ele não vem na resposta, e aqui nem o campo aparece.

const DE_ONDE: Record<NonNullable<Origem>, string> = { contratacao: 'Da Contratação', cadastro: 'Do cadastro', planilha: 'Da planilha', informado: '' };

function Lido({ rotulo, valor, origem }: { rotulo: string; valor: string | null; origem: Origem }) {
  return (
    <div className="min-w-0">
      <span className="block text-sm font-medium">{rotulo}</span>
      <span className="block min-h-11 break-words py-2.5 text-sm">
        {valor ?? 'Falta'}
        {origem && DE_ONDE[origem] && <span className={`block text-xs ${texto2}`}>{DE_ONDE[origem]}</span>}
      </span>
    </div>
  );
}

/** Os campos de uma pessoa: o que ela deixa mudar vira campo; o que vem do contrato feito no Regem é só lido. */
export function CamposDaPessoa({ p, r, hoje, id, comFerias, aoMudar }: { p: PessoaNaTela; r: Rascunho; hoje: string; id: string; comFerias: boolean; aoMudar: (r: Rascunho) => void }) {
  const pode = (c: CampoDito) => p.pode.includes(c);
  const mudar = (campos: Rascunho) => aoMudar({ ...r, ...campos });
  const nunca = r.nuncaTirou ?? p.ferias.nuncaTirou;
  const dica = (c: 'admissao' | 'contrato') => {
    const o = p[c].origem;
    return o && DE_ONDE[o] ? <p className={`text-xs ${texto2}`}>{DE_ONDE[o]}</p> : null;
  };
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,170px),1fr))] items-start gap-x-3 gap-y-3">
      {pode('admissao') ? (
        <div className="min-w-0 space-y-1">
          <Label htmlFor={`${id}-admissao`}>{NOME_DO_CAMPO.admissao}</Label>
          <Input id={`${id}-admissao`} type="date" max={hoje} className="min-w-0" value={r.admissao ?? p.admissao.valor ?? ''} onChange={(e) => mudar({ admissao: e.target.value })} />
          {dica('admissao')}
        </div>
      ) : (
        <Lido rotulo={NOME_DO_CAMPO.admissao} valor={p.admissao.valor && diaBr(p.admissao.valor)} origem={p.admissao.origem} />
      )}
      {pode('contrato') ? (
        <div className="min-w-0 space-y-1">
          <Label htmlFor={`${id}-contrato`}>{NOME_DO_CAMPO.contrato}</Label>
          <Select id={`${id}-contrato`} value={r.contrato ?? p.contrato.valor ?? ''} onChange={(e) => mudar({ contrato: e.target.value as Contrato | '' })}>
            <option value="">Escolha</option>
            {CONTRATOS.map((c) => (
              <option key={c.v} value={c.v}>
                {c.rotulo}
              </option>
            ))}
          </Select>
          {dica('contrato')}
        </div>
      ) : (
        <Lido rotulo={NOME_DO_CAMPO.contrato} valor={p.contrato.valor && NOME_DO_CONTRATO[p.contrato.valor]} origem={p.contrato.origem} />
      )}
      {p.salario &&
        (pode('salario') ? (
          <div className="min-w-0 space-y-1">
            <Label htmlFor={`${id}-salario`}>{NOME_DO_CAMPO.salario}</Label>
            <InputMoeda id={`${id}-salario`} value={r.salario ?? campoDosCentavos(p.salario.valor)} onChange={(salario) => mudar({ salario })} />
          </div>
        ) : (
          <Lido rotulo={NOME_DO_CAMPO.salario} valor={p.salario.valor == null ? null : reais(p.salario.valor)} origem={p.salario.origem} />
        ))}
      {comFerias && pode('ferias') && (
        <div className="min-w-0 space-y-1">
          <Label htmlFor={`${id}-ferias`}>{NOME_DO_CAMPO.ferias}</Label>
          <Input
            id={`${id}-ferias`}
            type="date"
            max={hoje}
            className="min-w-0"
            disabled={nunca}
            value={nunca ? '' : (r.ferias ?? p.ferias.ultimas ?? '')}
            onChange={(e) => mudar({ ferias: e.target.value, nuncaTirou: false })}
            aria-describedby={`${id}-ferias-dica`}
          />
          <p id={`${id}-ferias-dica`} className={`text-xs ${texto2}`}>
            O primeiro dia delas.
          </p>
          <Marca id={`${id}-nunca`} marcada={nunca} aoMudar={(v) => mudar(v ? { nuncaTirou: true, ferias: '' } : { nuncaTirou: false })}>
            Ainda não tirou férias
          </Marca>
        </div>
      )}
    </div>
  );
}

/** As últimas férias só entram quando fazem falta para a conta, ou quando já foram ditas. */
export const pedeAsFerias = (p: PessoaNaTela): boolean => p.falta.includes('ultimas_ferias') || !!p.ferias.ultimas || p.ferias.nuncaTirou;

type Quais = 'todos' | 'faltam' | 'prontos';

export function DadosQueFaltam({
  primeiraVez,
  aoVoltar,
  aoMudou,
}: {
  /** Ninguém tem os dados ainda: esta é a tela de Prazos, sem para onde voltar. */
  primeiraVez: boolean;
  aoVoltar: () => void;
  aoMudou: () => void;
}) {
  const leitura = useLeitura<DadosDeTodos>(apiPrazos.dados, 0, 'Não consegui ler os dados das pessoas agora.');
  const [rascunhos, setRascunhos] = useState<Record<string, Rascunho>>({});
  const [quais, setQuais] = useState<Quais | null>(null);
  const [busca, setBusca] = useState('');
  const [planilha, setPlanilha] = useState(false);
  const [saindo, setSaindo] = useState(false);
  const envio = useEnvio();
  const d = leitura.l.tipo === 'ok' ? leitura.l.v : null;

  const corpos = d ? d.pessoas.map((p) => corpoDaPessoa(p, rascunhos[p.id])).filter((c) => c !== null) : [];
  const gravado = (novo: DadosDeTodos) => {
    leitura.trocar(novo);
    setRascunhos({});
    aoMudou();
    toast.success(novo.contagem.faltam ? 'Gravado. Os prazos de quem está completo já aparecem.' : 'Gravado. Os prazos de todos já aparecem.');
  };
  const gravar = () => {
    if (!corpos.length) return;
    void envio.mandar(
      corpos,
      () => apiPrazos.gravarDados({ pessoas: corpos }),
      gravado,
      (e) => {
        if (e.code !== 'DADOS_MUDARAM' || !d) return false;
        // Nada foi gravado. Quem mudou aparece como está agora, sem o rascunho; o dos outros fica.
        const agora = new Map((doErro<{ pessoas: PessoaNaTela[] }>(e).pessoas ?? []).map((p) => [p.id, p]));
        leitura.trocar({ ...d, pessoas: d.pessoas.map((p) => agora.get(p.id) ?? p) });
        setRascunhos((r) => Object.fromEntries(Object.entries(r).filter(([id]) => !agora.has(id))));
        return false;
      },
    );
  };
  const voltar = () => (corpos.length ? setSaindo(true) : aoVoltar());

  const alto = primeiraVez ? (
    <Faixa tom="ouro" titulo={d?.comValores === false ? 'Faltam dois dados de cada pessoa' : 'Faltam três dados de cada pessoa'}>
      {d?.comValores === false ? 'O dia em que entrou e o contrato. O salário é com o presidente.' : 'O dia em que entrou, o contrato e o salário.'} Com eles, o Regem conta todos os prazos. Quem entrou pela
      Contratação já está pronto.
    </Faixa>
  ) : (
    <TopoDeDentro caminho="Prazos › Dados das pessoas" voltar="Voltar aos prazos" aoVoltar={voltar}>
      Sem o dia em que a pessoa entrou e o contrato, ninguém avisa dos prazos dela.
    </TopoDeDentro>
  );

  let corpo: React.ReactNode;
  if (leitura.l.tipo === 'lendo')
    corpo = (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando as pessoas…
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  else if (leitura.l.tipo === 'erro')
    corpo = (
      <Card className="p-4">
        <Falhou msg={leitura.l.msg} tentar={leitura.carregar} />
      </Card>
    );
  else {
    const { pessoas, contagem, hoje } = leitura.l.v;
    const mostra: Quais = quais ?? (contagem.faltam ? 'faltam' : 'todos');
    const texto = semAcento(busca.trim());
    const linhas = pessoas.filter((p) => (mostra === 'todos' || (mostra === 'faltam') === p.falta.length > 0) && (!texto || semAcento(`${p.nome} ${p.funcao} ${p.loja}`).includes(texto)));
    const opcoes: { q: Quais; rotulo: string; n: number }[] = [
      { q: 'faltam', rotulo: 'Falta o dado', n: contagem.faltam },
      { q: 'prontos', rotulo: 'Prontos', n: contagem.prontos },
    ];
    corpo = (
      <>
        <SituacoesContadas
          todas={{ rotulo: 'Todos', n: contagem.todos }}
          opcoes={opcoes.map(({ rotulo, n }) => ({ rotulo, n }))}
          valor={opcoes.findIndex((o) => o.q === mostra)}
          aoMudar={(i) => setQuais(i < 0 ? 'todos' : opcoes[i].q)}
        />
        {pessoas.length > 8 && (
          <div className="flex flex-wrap items-end gap-3">
            <FiltroBusca id="dados-busca" valor={busca} aoMudar={setBusca} placeholder="Nome ou função" />
          </div>
        )}
        {linhas.length === 0 ? (
          <Card className={`p-6 text-center text-sm ${texto2}`}>{pessoas.length ? 'Ninguém com esse filtro.' : 'Nenhuma pessoa com contrato nesta loja.'}</Card>
        ) : (
          <fieldset disabled={envio.enviando} className="min-w-0">
            <legend className="sr-only">Os dados de cada pessoa</legend>
            <ul className="space-y-2">
              {linhas.map((p) => (
                <li key={p.id}>
                  <Card className="min-w-0 space-y-3 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <span className="min-w-0 flex-1 basis-52">
                        <b className="block break-words">{p.nome}</b>
                        <span className={`block break-words text-sm ${texto2}`}>{[p.funcao, p.loja].filter(Boolean).join(' · ')}</span>
                      </span>
                      {p.falta.length ? (
                        <SeloDoPrazo tom="ouro">Falta {p.faltaTexto}</SeloDoPrazo>
                      ) : (
                        <SeloDoPrazo tom="ok">{p.daContratacao ? 'Pronto, da Contratação' : 'Pronto'}</SeloDoPrazo>
                      )}
                    </div>
                    <CamposDaPessoa p={p} r={rascunhos[p.id] ?? {}} hoje={hoje} id={`dados-${p.id}`} comFerias={pedeAsFerias(p)} aoMudar={(r) => setRascunhos((a) => ({ ...a, [p.id]: r }))} />
                  </Card>
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        <ForaDaListaDosPrazos itens={leitura.l.v.foraDaLista} />
        <div className="sticky bottom-0 z-10 space-y-2 rounded-lg border border-border bg-card p-3 shadow-sm">
          {envio.erro && (
            <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2 text-sm">
              {envio.erro}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" className={BOTAO_DO_PE} disabled={!corpos.length || envio.enviando} onClick={gravar}>
              {envio.enviando ? 'Gravando…' : 'Gravar os que preenchi'}
            </Button>
            <span className={`min-w-0 flex-1 basis-52 break-words text-sm ${texto2}`} role="status">
              {corpos.length ? `${plural(corpos.length, 'pessoa preenchida', 'pessoas preenchidas')}, ainda sem gravar.` : `Dá para gravar pela metade e voltar depois.${leitura.l.v.comValores ? ' O salário só você vê.' : ''}`}
            </span>
          </div>
        </div>
      </>
    );
  }

  return (
    <div className="space-y-4">
      {alto}
      {d?.comValores && (
        <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setPlanilha(true)}>
          Trazer a planilha da contabilidade
        </Button>
      )}
      {leitura.l.tipo === 'ok' && leitura.l.velha && <Falhou msg={`${leitura.l.velha} Os dados são os da leitura de antes.`} tentar={leitura.carregar} />}
      {corpo}
      {planilha && (
        <GavetaDaPlanilha
          aoFechar={() => setPlanilha(false)}
          aoGravar={(novo) => {
            setPlanilha(false);
            gravado(novo);
          }}
        />
      )}
      {saindo && (
        <Dialogo
          alerta
          titulo="Sair sem gravar?"
          aoFechar={() => setSaindo(false)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setSaindo(false)}>
                Continuar preenchendo
              </Button>
              <Button type="button" variant="destructive" onClick={aoVoltar}>
                Sair sem gravar
              </Button>
            </>
          }
        >
          <p className="text-sm">{plural(corpos.length, 'pessoa está preenchida', 'pessoas estão preenchidas')} e ainda sem gravar. Se sair agora, isso se perde.</p>
        </Dialogo>
      )}
    </div>
  );
}
