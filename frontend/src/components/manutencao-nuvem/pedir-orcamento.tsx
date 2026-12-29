'use client';

import { useEffect, useId, useState } from 'react';
import { FornecedorNovo } from '@/components/compras/cotacao/fornecedor-novo';
import { Escolha, Quadro } from '@/components/cozinha/pecas';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Faixa, Marca } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { apiManutencaoNuvem as api } from '@/lib/api-manutencao-nuvem';
import {
  chaveDaEmpresa, corpoDoOrcamento, corpoDoQueJaTem, faltaNaResposta, faltaNoOrcamento, marcadas,
  type DeQue, type EmpresaMarcada, type EmpresaOferecida, type TelaDoOrcamentoNovo,
} from '@/lib/manutencao-nuvem';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Campo, QuadroLendo, useDaNuvem, useEnvio } from './pecas';

// "PEDIR ORÇAMENTO" (MT-6): o que é, até quando e para quem. Guardar isto não manda nada: em seguida a pessoa confere a mensagem e digita
// "enviar" e o número. O orçamento que a loja já tem na mão entra pronto na comparação. Com um pedido aberto, as empresas novas entram nele e
// orçam a mesma coisa.

interface Aberto {
  id: string;
  nome: string;
  /** As empresas que esperam a mensagem do Regem: a conferência abre em seguida. */
  mandar?: string[];
}
interface Base {
  de: { que: DeQue; id: string; nome: string };
  aoMudar: () => void;
  aoFechar: () => void;
  aoPronto: (o: Aberto) => void;
}
const TITULO = 'Pedir orçamento';

export function PedirOrcamento(p: Base) {
  const { l, carregar } = useDaNuvem(() => api.orcamentoNovo(p.de), 0, 'Não consegui preparar o pedido de orçamento agora.');
  if (l.tipo !== 'ok') return <QuadroLendo titulo={TITULO} texto="Preparando o pedido…" erro={l.tipo === 'erro' ? l.msg : ''} tentar={carregar} aoFechar={p.aoFechar} />;
  const d = l.v;
  if (!d.emUso || d.cabem <= 0)
    return (
      <Dialogo
        titulo={TITULO}
        aoFechar={p.aoFechar}
        rodape={
          <Button type="button" variant="outline" data-foco-inicial onClick={p.aoFechar}>
            Voltar
          </Button>
        }
      >
        <p className="break-words text-sm">
          {d.cabem <= 0
            ? 'Este orçamento já tem todas as empresas que cabem. Escolha uma delas, ou encerre e peça de novo.'
            : p.de.que === 'servico'
              ? 'Esta manutenção está fora da agenda. Volte com ela para pedir orçamento.'
              : 'Este aparelho está fora de uso. Volte a usar para pedir orçamento.'}
        </p>
      </Dialogo>
    );
  return <Formulario d={d} {...p} />;
}

const comId = (e: EmpresaOferecida, marcada: boolean): EmpresaMarcada => ({ ...e, id: uuid(), marcada });
/** Já marca quem tem contato no cadastro, até o limite da loja: a pessoa ainda confere cada uma antes de mandar. */
function sugeridas(d: TelaDoOrcamentoNovo): EmpresaMarcada[] {
  let cabem = Math.min(d.quantas, d.cabem);
  return d.empresas.map((e) => comId(e, !!e.contato && cabem-- > 0));
}

function Formulario({ d, de, aoMudar, aoFechar, aoPronto }: Base & { d: TelaDoOrcamentoNovo }) {
  const [doQue, doDia, daEmpresa, doPreco, doVem, doInclui] = [useId(), useId(), useId(), useId(), useId(), useId()];
  const [como, setComo] = useState<'pedir' | 'tenho'>(d.naoPede ? 'tenho' : 'pedir');
  const [campos, setCampos] = useState(() => ({ oQue: d.oQue, ate: d.ate ?? '', empresas: sugeridas(d) }));
  const [resposta, setResposta] = useState({ reais: '', vemEm: '', inclui: '', naoFaz: false });
  /** De quem é o orçamento que a loja já tem. */
  const [qual, setQual] = useState('');
  const [outra, setOutra] = useState(!campos.empresas.length);
  const { enviando, erro, setErro, mandar } = useEnvio({ aoMudar, aoFechar });
  const mudar = (mais: Partial<typeof campos>) => {
    setErro('');
    setCampos((antes) => ({ ...antes, ...mais }));
  };
  const entrar = (e: EmpresaOferecida) => {
    const ja = campos.empresas.find((x) => (e.fornecedorId ? x.fornecedorId === e.fornecedorId : chaveDaEmpresa(x.nome) === chaveDaEmpresa(e.nome)));
    const nova = ja ?? comId(e, true);
    mudar({ empresas: ja ? campos.empresas.map((x) => (x === ja ? { ...x, marcada: true } : x)) : [...campos.empresas, nova] });
    setQual(nova.id);
    setOutra(false);
  };
  const pronto = (r: { id: string; repetido: boolean; texto: string }) => {
    const mandaveis = como === 'pedir' && d.compras.ligada ? marcadas(campos).filter((e) => e.fornecedorId).map((e) => e.id) : [];
    // Com a mensagem por conferir, o recado é o do diálogo que abre em seguida.
    if (!mandaveis.length) toast.success(r.texto, 9_000);
    aoPronto({ id: r.id, nome: d.de.nome, ...(mandaveis.length ? { mandar: mandaveis } : {}) });
  };
  const guardar = () => {
    if (como === 'pedir') {
      const falta = faltaNoOrcamento(campos, Math.min(d.quantas, d.cabem));
      if (falta) return setErro(falta);
      return void mandar((id) => api.pedirOrcamento(corpoDoOrcamento(id, de, campos)), pronto);
    }
    const e = campos.empresas.find((x) => x.id === qual);
    const falta = campos.oQue.trim().length < 2 ? 'Diga o que é o orçamento.' : !e ? 'Escolha de qual empresa é.' : faltaNaResposta(resposta);
    if (falta || !e) return setErro(falta ?? '');
    void mandar((id) => api.pedirOrcamento(corpoDoQueJaTem(id, de, campos, e, resposta)), pronto);
  };
  const vaoPeloRegem = d.compras.ligada && marcadas(campos).some((e) => e.fornecedorId);
  return (
    <Quadro
      titulo={TITULO}
      botao={como === 'tenho' ? 'Guardar' : vaoPeloRegem ? 'Conferir a mensagem' : 'Guardar e ver o texto'}
      pronto={!outra || !campos.empresas.length}
      enviando={enviando}
      erro={erro}
      aoFechar={aoFechar}
      aoEnviar={guardar}
    >
      <p className="break-words">
        <b>{d.de.nome}</b>
        {d.loja && `. ${d.loja}`}
      </p>
      {d.naoPede ? (
        <Faixa tom="neutro">{d.naoPede} Você ainda pode anotar um orçamento que recebeu.</Faixa>
      ) : (
        <Escolha
          rotulo="Como vai ser"
          opcoes={[
            { id: 'pedir' as const, nome: 'Pedir às empresas', texto: 'Eu escrevo a mensagem, e você confere antes de sair' },
            { id: 'tenho' as const, nome: 'Já tenho um orçamento', texto: 'Entra na comparação, ao lado dos outros' },
          ]}
          valor={como}
          aoMudar={(v) => {
            setErro('');
            setComo(v);
          }}
        />
      )}
      {d.aberto ? (
        <Faixa tom="info" titulo="Já há um pedido aberto">
          {d.oQue}. As que você escolher agora entram nele, para comparar a mesma coisa.
        </Faixa>
      ) : (
        <>
          <Campo id={doQue} rotulo="O que é para orçar">
            <Input id={doQue} autoComplete="off" maxLength={200} value={campos.oQue} onChange={(e) => mudar({ oQue: e.target.value })} />
          </Campo>
          <Campo id={doDia} rotulo="Precisa até (opcional)" dica="Em branco, vai escrito que é o quanto antes.">
            <Input id={doDia} type="date" min={d.hoje} className="max-w-52" value={campos.ate} onChange={(e) => mudar({ ate: e.target.value })} />
          </Campo>
        </>
      )}
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">{como === 'pedir' ? `Para quem pedir, até ${Math.min(d.quantas, d.cabem)} de cada vez` : 'De qual empresa é'}</legend>
        {campos.empresas.map((e) =>
          como === 'pedir' ? (
            <Marca key={e.id} id={`${daEmpresa}-${e.id}`} marcada={e.marcada} aoMudar={(v) => mudar({ empresas: campos.empresas.map((x) => (x.id === e.id ? { ...x, marcada: v } : x)) })}>
              <OQueSeSabe e={e} ligada={d.compras.ligada} />
            </Marca>
          ) : (
            <label key={e.id} htmlFor={`${daEmpresa}-${e.id}`} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-input bg-card p-3">
              <input id={`${daEmpresa}-${e.id}`} type="radio" name={daEmpresa} checked={qual === e.id} onChange={() => setQual(e.id)} className="mt-0.5 h-5 w-5 flex-none accent-[hsl(var(--primary))]" />
              <span className="min-w-0 break-words font-semibold">
                <OQueSeSabe e={e} ligada={false} />
              </span>
            </label>
          ),
        )}
        {outra ? (
          <OutraEmpresa ligada={d.compras.ligada} aoEscolher={entrar} aoCancelar={campos.empresas.length ? () => setOutra(false) : undefined} />
        ) : (
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setOutra(true)}>
            ＋ Outra empresa
          </Button>
        )}
      </fieldset>
      {como === 'tenho' && (
        <>
          <Campo id={doPreco} rotulo="Preço" dica="Se ela não cobra, escreva zero.">
            <InputMoeda id={doPreco} className="max-w-52" value={resposta.reais} onChange={(reais) => setResposta({ ...resposta, reais })} />
          </Campo>
          <Campo id={doVem} rotulo="Dia em que pode vir (opcional)">
            <Input id={doVem} type="date" min={d.hoje} className="max-w-52" value={resposta.vemEm} onChange={(e) => setResposta({ ...resposta, vemEm: e.target.value })} />
          </Campo>
          <Campo id={doInclui} rotulo="O que inclui (opcional)">
            <textarea id={doInclui} rows={2} maxLength={300} className={AREA_DE_TEXTO} value={resposta.inclui} onChange={(e) => setResposta({ ...resposta, inclui: e.target.value })} />
          </Campo>
        </>
      )}
      {como === 'pedir' && d.compras.porque && <p className={`break-words ${texto2}`}>{d.compras.porque}</p>}
    </Quadro>
  );
}

/** Quem é, por onde se fala com ela e o que a loja já viu dela. */
function OQueSeSabe({ e, ligada }: { e: EmpresaMarcada; ligada: boolean }) {
  return (
    <>
      <span className="block">{e.nome}</span>
      <span className={`block font-normal ${texto2}`}>{[e.nota, e.contato ?? (ligada && !e.fornecedorId ? 'Só o nome: a mensagem você manda por fora' : '')].filter(Boolean).join('. ')}</span>
    </>
  );
}

const ESPERA_MS = 300;
/** Procura no cadastro de fornecedores; a que não está lá entra com o contato, ou só pelo nome. */
function OutraEmpresa({ ligada, aoEscolher, aoCancelar }: { ligada: boolean; aoEscolher: (e: EmpresaOferecida) => void; aoCancelar?: () => void }) {
  const campo = useId();
  const [busca, setBusca] = useState('');
  const [vez, setVez] = useState(0);
  const [cadastrando, setCadastrando] = useState(false);
  const { l, carregar } = useDaNuvem(() => api.empresas(busca.trim() || undefined), vez, 'Não consegui procurar no cadastro agora.');
  useEffect(() => {
    if (!busca) return;
    const espera = setTimeout(() => setVez((v) => v + 1), ESPERA_MS);
    return () => clearTimeout(espera);
  }, [busca]);
  const nome = busca.trim();
  const achadas = l.tipo === 'ok' ? l.v.empresas : [];
  if (cadastrando)
    return (
      <FornecedorNovo
        aoCadastrar={(f) => aoEscolher({ fornecedorId: f.id, nome: f.nome, contato: null, nota: 'Entrou agora no cadastro' })}
        aoCancelar={() => setCadastrando(false)}
      />
    );
  return (
    <div className="space-y-3 rounded-md border border-border bg-secondary p-3">
      <Campo id={campo} rotulo="Nome da empresa">
        <Input
          id={campo}
          autoFocus
          autoComplete="off"
          maxLength={120}
          value={busca}
          placeholder="Procurar no cadastro de fornecedores"
          onChange={(e) => {
            setBusca(e.target.value);
            // Apagou tudo: volta a lista do começo, sem esperar.
            if (!e.target.value) setVez((v) => v + 1);
          }}
          onKeyDown={(e) => {
            // O Enter daqui é da procura, e não do pedido inteiro.
            if (e.key === 'Enter') e.preventDefault();
          }}
        />
      </Campo>
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {achadas.length > 0 && (
        <ul className="space-y-1">
          {achadas.map((e) => (
            <li key={e.fornecedorId}>
              <button type="button" className="block min-h-11 w-full rounded-md border border-input bg-card px-3 py-2 text-left hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => aoEscolher(e)}>
                <b className="block break-words">{e.nome}</b>
                <span className={`block break-words ${texto2}`}>{[e.nota, e.contato].filter(Boolean).join('. ')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p role="status" className={`break-words ${texto2}`}>
        {l.tipo === 'ok' && (l.v.mais ? 'Há mais no cadastro: escreva mais um pedaço do nome.' : nome && !achadas.length ? 'Nenhuma com este nome no cadastro.' : '')}
      </p>
      <div className="flex flex-wrap gap-2">
        {ligada && (
          <Button type="button" size="sm" variant="outline" className="h-auto min-h-10 whitespace-normal bg-card" onClick={() => setCadastrando(true)}>
            ＋ Cadastrar com o contato
          </Button>
        )}
        {nome.length >= 2 && (
          <Button type="button" size="sm" variant="outline" className="h-auto min-h-10 min-w-0 whitespace-normal break-words bg-card" onClick={() => aoEscolher({ fornecedorId: null, nome, contato: null, nota: '' })}>
            Só o nome: {nome}
          </Button>
        )}
        {aoCancelar && (
          <Button type="button" size="sm" variant="outline" className="h-auto min-h-10 whitespace-normal bg-card" onClick={aoCancelar}>
            Voltar às sugeridas
          </Button>
        )}
      </div>
    </div>
  );
}
