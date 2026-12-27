'use client';

import { useRef, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiPrazos } from '@/lib/api-prazos-pessoas';
import {
  corpoDaLinha,
  daParaTrazer,
  NOME_DO_CAMPO,
  plural,
  valorDoCampo,
  type CampoDito,
  type DadosDeTodos,
  type LinhaCasada,
  type PreviaDaPlanilha,
} from '@/lib/prazos-pessoas';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { BOTAO_DO_PE, Marca, Secao } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { Faixa, SeloDoPrazo } from './pecas';
import { ACEITA_PLANILHA, CampoDoArquivo, recusaDaPlanilha } from './quadro-do-envio';
import { useEnvio } from './use-envio';

// "TRAZER A PLANILHA DA CONTABILIDADE" (DP-2): o arquivo é lido e nada é gravado; a prévia diz quem casou, o que é novo e o que está diferente
// do que já foi dito. O novo já vem marcado; o diferente só entra se a pessoa marcar. O CPF serve para achar a pessoa e não volta para a tela.

type Marcados = Record<number, ReadonlySet<CampoDito>>;
const deInicio = (p: PreviaDaPlanilha): Marcados =>
  Object.fromEntries(p.casaram.map((l) => [l.linha, new Set(l.problema ? [] : l.campos.filter((c) => c.situacao === 'novo').map((c) => c.campo))]));

type Estado = { tipo: 'escolher' } | { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'previa'; p: PreviaDaPlanilha };

function Linha({ l, marcados, aoMarcar }: { l: LinhaCasada; marcados: ReadonlySet<CampoDito>; aoMarcar: (campo: CampoDito, sim: boolean) => void }) {
  return (
    <li className="space-y-2 rounded-lg border border-border p-3">
      <div>
        <b className="block break-words">{l.pessoa.nome}</b>
        <span className={`block break-words text-xs ${texto2}`}>
          {[l.pessoa.funcao, l.pessoa.loja].filter(Boolean).join(' · ')}. Linha {l.linha}
          {l.por === 'cpf' ? ', achada pelo CPF' : `, achada pelo nome "${l.nome}"`}
        </span>
      </div>
      {l.problema && <Faixa tom="warn">{l.problema}</Faixa>}
      {l.campos.filter(daParaTrazer).map((c) => (
        <Marca key={c.campo} id={`planilha-${l.linha}-${c.campo}`} marcada={marcados.has(c.campo)} aoMudar={(v) => aoMarcar(c.campo, v)}>
          {NOME_DO_CAMPO[c.campo]}: {valorDoCampo(c.campo, c.para)}
          {c.situacao === 'diferente' && <span className={`block font-normal ${texto2}`}>Hoje está {valorDoCampo(c.campo, c.de)}</span>}
        </Marca>
      ))}
      {l.campos
        .filter((c) => c.situacao === 'do_contrato')
        .map((c) => (
          <p key={c.campo} className="break-words text-sm">
            {NOME_DO_CAMPO[c.campo]}: a planilha diz {valorDoCampo(c.campo, c.para)}. Vale o do contrato feito no Regem, {valorDoCampo(c.campo, c.de)}.
          </p>
        ))}
      {l.naoLidos.map((n) => (
        <p key={n.coluna} className="break-words text-sm">
          Não entendi a coluna &quot;{n.coluna}&quot;: está escrito &quot;{n.texto}&quot;.
        </p>
      ))}
    </li>
  );
}

const temNovidade = (l: LinhaCasada): boolean => !!l.problema || l.naoLidos.length > 0 || l.campos.some((c) => c.situacao !== 'igual');

export function GavetaDaPlanilha({ aoFechar, aoGravar }: { aoFechar: () => void; aoGravar: (d: DadosDeTodos) => void }) {
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [estado, setEstado] = useState<Estado>({ tipo: 'escolher' });
  const [marcados, setMarcados] = useState<Marcados>({});
  const ler = useRef(soAMaisNova()).current;
  const envio = useEnvio();

  const abrir = (f: File) => {
    setEstado({ tipo: 'lendo' });
    envio.setErro('');
    void ler(
      () => apiPrazos.previa(f),
      (p) => {
        setMarcados(deInicio(p));
        setEstado({ tipo: 'previa', p });
      },
      (e) => setEstado({ tipo: 'erro', msg: handleApiError(e, 'Não consegui ler a planilha agora. Tente de novo.') }),
    );
  };
  const escolher = (f: File | null) => {
    setArquivo(f);
    ler.invalidar();
    if (f) abrir(f);
    else setEstado({ tipo: 'escolher' });
  };

  const p = estado.tipo === 'previa' ? estado.p : null;
  const pessoas = p ? p.casaram.map((l) => corpoDaLinha(l, marcados[l.linha] ?? new Set())).filter((c) => c !== null) : [];
  const gravar = () => {
    if (!pessoas.length) return;
    void envio.mandar(
      pessoas,
      () => apiPrazos.gravarDados({ origem: 'planilha', pessoas }),
      aoGravar,
      (e) => {
        // Alguém mudou os dados no meio: nada foi gravado, e a planilha é conferida de novo contra o que está agora.
        if (e.code !== 'DADOS_MUDARAM' || !arquivo) return false;
        abrir(arquivo);
        return false;
      },
    );
  };
  const comNovidade = p?.casaram.filter(temNovidade) ?? [];
  const iguais = (p?.casaram.length ?? 0) - comNovidade.length;

  return (
    <Gaveta
      titulo="Trazer a planilha da contabilidade"
      aoFechar={aoFechar}
      media
      rodape={
        <>
          <Button type="button" variant="outline" disabled={envio.enviando} onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" className={BOTAO_DO_PE} disabled={!pessoas.length || envio.enviando} onClick={gravar}>
            {envio.enviando ? 'Gravando…' : pessoas.length ? `Gravar ${plural(pessoas.length, 'pessoa', 'pessoas')}` : 'Gravar'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <p className="break-words">
          O Regem procura as colunas de nome, CPF, admissão, contrato, salário e férias. O CPF só serve para achar a pessoa. Nada é gravado antes de você conferir.
        </p>
        <CampoDoArquivo
          id="planilha-arquivo"
          rotulo="A planilha"
          dica="Excel (.xlsx) ou CSV, até 2 MB."
          aceita={ACEITA_PLANILHA}
          arquivo={arquivo}
          recusa={recusaDaPlanilha}
          aoEscolher={escolher}
          desligado={envio.enviando || estado.tipo === 'lendo'}
        />
        {envio.erro && (
          <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
            {envio.erro}
          </p>
        )}
        {estado.tipo === 'lendo' && (
          <div aria-busy="true">
            <p className="sr-only" role="status">
              Lendo a planilha…
            </p>
            <SkeletonList rows={3} />
          </div>
        )}
        {estado.tipo === 'erro' && (
          <div role="alert" className="space-y-2 rounded-md bg-destructive/10 px-3 py-2">
            <p className="break-words">{estado.msg}</p>
            {arquivo && (
              <Button type="button" variant="outline" size="sm" onClick={() => abrir(arquivo)}>
                Tentar de novo
              </Button>
            )}
          </div>
        )}
        {p && (
          <div className="space-y-4" data-previa>
            <div className="flex flex-wrap gap-1.5" role="status">
              <SeloDoPrazo tom="neu">{plural(p.resumo.linhas, 'linha lida', 'linhas lidas')}</SeloDoPrazo>
              <SeloDoPrazo tom="ok">{plural(p.resumo.casaram, 'pessoa achada', 'pessoas achadas')}</SeloDoPrazo>
              {p.resumo.naoCasaram > 0 && <SeloDoPrazo tom="warn">{plural(p.resumo.naoCasaram, 'linha sem pessoa', 'linhas sem pessoa')}</SeloDoPrazo>}
              {p.resumo.diferentes > 0 && <SeloDoPrazo tom="ouro">{plural(p.resumo.diferentes, 'diferente do que já está', 'diferentes do que já está')}</SeloDoPrazo>}
            </div>
            {comNovidade.length > 0 && (
              <Secao titulo="O que a planilha traz">
                <p className={texto2}>O que é novo já vem marcado. O que está diferente só muda se você marcar.</p>
                <ul className="space-y-2">
                  {comNovidade.map((l) => (
                    <Linha
                      key={l.linha}
                      l={l}
                      marcados={marcados[l.linha] ?? new Set()}
                      aoMarcar={(campo, sim) =>
                        setMarcados((m) => {
                          const novo = new Set(m[l.linha] ?? []);
                          if (sim) novo.add(campo);
                          else novo.delete(campo);
                          return { ...m, [l.linha]: novo };
                        })
                      }
                    />
                  ))}
                </ul>
              </Secao>
            )}
            {iguais > 0 && <p className={texto2}>{iguais === 1 ? '1 pessoa já está igual à planilha.' : `${iguais} pessoas já estão iguais à planilha.`}</p>}
            {p.naoCasaram.length > 0 && (
              <Secao titulo="Linhas que não achei na equipe">
                <ul className="space-y-1">
                  {p.naoCasaram.map((n) => (
                    <li key={n.linha} className="break-words">
                      <b>{n.nome || `Linha ${n.linha}`}</b> <span className={texto2}>(linha {n.linha}).</span> {n.texto}
                    </li>
                  ))}
                </ul>
              </Secao>
            )}
            {p.foraDaPlanilha.length > 0 && (
              <Secao titulo="Da equipe, sem linha na planilha">
                <ul className="space-y-1">
                  {p.foraDaPlanilha.map((f) => (
                    <li key={f.id} className="break-words">
                      <b>{f.nome}</b>
                      {f.faltaTexto ? `: falta ${f.faltaTexto}.` : ': nada falta.'}
                    </li>
                  ))}
                </ul>
              </Secao>
            )}
          </div>
        )}
      </div>
    </Gaveta>
  );
}
