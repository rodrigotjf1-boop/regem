'use client';

import { useState } from 'react';
import type { AjustesDoEsocialResposta, MudancaDosAjustesDoEsocial } from '@/lib/api-esocial';
import { cnpjComMascara, cnpjLimpo, cnpjValido, mascaraCnpj } from '@/lib/br';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FiltroBusca, Selo, semAcento, texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';

// "OS DADOS QUE SÓ A CONTABILIDADE TEM" (protótipo, aba "eSocial", o item 2 do "O que falta para ligar" e o "Informar os dados"):
// o CNPJ do sindicato, o CNPJ de cada loja (o estabelecimento) e o cargo e o CBO de cada função. O CNPJ aceita letras (o
// alfanumérico, IN RFB 2.229/2024) pela mesma conta do servidor (`lib/br.ts` espelha `common/cnpj.ts`). Vai só o que mudou (V16);
// o servidor confere tudo de novo (a forma, que a loja e a função são da empresa) e só o presidente grava. O gerente só vê.

type Funcao = AjustesDoEsocialResposta['dados']['funcoes'][number];

const cnpjNaTela = (v: string | null) => (v ? cnpjComMascara(v) : '');
const soDigitos = (v: string) => v.replace(/\D/g, '');

export function DadosDaContabilidade({
  dados,
  aoFechar,
  aoGravar,
}: {
  dados: AjustesDoEsocialResposta;
  aoFechar: () => void;
  /** `true` = gravado (a gaveta fecha). */
  aoGravar: (mudanca: MudancaDosAjustesDoEsocial) => Promise<boolean>;
}) {
  const so = !dados.podeMudar;
  const [sindicato, setSindicato] = useState(cnpjNaTela(dados.dados.cnpjSindicato));
  const [lojas, setLojas] = useState<Record<string, string>>(() => Object.fromEntries(dados.dados.lojas.map((l) => [l.unidadeId, cnpjNaTela(l.cnpj)])));
  const [funcoes, setFuncoes] = useState<Record<string, { cbo: string; cargo: string }>>(() =>
    Object.fromEntries(dados.dados.funcoes.map((f) => [f.funcaoId, { cbo: f.cbo ?? '', cargo: f.nomeCargo ?? '' }])),
  );
  const [busca, setBusca] = useState('');
  const [gravando, setGravando] = useState(false);
  const [tentou, setTentou] = useState(false);

  // As recusas de cada campo (a mesma regra do servidor), mostradas depois do primeiro "Salvar".
  const erroSindicato = sindicato.trim() && !cnpjValido(sindicato) ? 'O CNPJ do sindicato não confere (os dígitos).' : '';
  const erroLoja = (id: string) => (lojas[id]?.trim() && !cnpjValido(lojas[id]) ? 'O CNPJ não confere (os dígitos).' : '');
  const erroFuncao = (id: string) => {
    const f = funcoes[id];
    if (!f) return '';
    const cbo = soDigitos(f.cbo);
    if (!cbo && !f.cargo.trim()) return '';
    if (!/^\d{6}$/.test(cbo)) return 'O CBO tem 6 números (a tabela do Ministério do Trabalho).';
    if (!f.cargo.trim() || f.cargo.trim().length > 100) return 'Informe o nome do cargo (até 100 letras) junto do CBO.';
    return '';
  };
  const algumErro = !!erroSindicato || dados.dados.lojas.some((l) => erroLoja(l.unidadeId)) || dados.dados.funcoes.some((f) => erroFuncao(f.funcaoId));

  function mudanca(): MudancaDosAjustesDoEsocial {
    const m: MudancaDosAjustesDoEsocial = {};
    const sind = sindicato.trim() ? cnpjLimpo(sindicato) : null;
    if (sind !== (dados.dados.cnpjSindicato ?? null)) m.cnpjSindicato = sind;
    const ls = dados.dados.lojas
      .map((l) => ({ unidadeId: l.unidadeId, cnpj: lojas[l.unidadeId]?.trim() ? cnpjLimpo(lojas[l.unidadeId]) : null, antes: l.cnpj ?? null }))
      .filter((l) => l.cnpj !== l.antes)
      .map(({ unidadeId, cnpj }) => ({ unidadeId, cnpj }));
    if (ls.length) m.lojas = ls;
    const fs = dados.dados.funcoes
      .map((f) => {
        const v = funcoes[f.funcaoId];
        const cbo = soDigitos(v?.cbo ?? '') || null;
        const cargo = cbo ? (v?.cargo ?? '').replace(/\s+/g, ' ').trim() || null : null;
        return { funcaoId: f.funcaoId, cbo, nomeCargo: cargo, mudou: cbo !== (f.cbo ?? null) || cargo !== (f.nomeCargo ?? null) };
      })
      .filter((f) => f.mudou)
      .map(({ funcaoId, cbo, nomeCargo }) => ({ funcaoId, cbo, nomeCargo }));
    if (fs.length) m.funcoes = fs;
    return m;
  }

  const pendentes = Object.keys(mudanca()).length;

  async function salvar() {
    setTentou(true);
    if (algumErro) return;
    setGravando(true);
    const ok = await aoGravar(mudanca());
    setGravando(false);
    if (ok) aoFechar();
  }

  // As funções em admissão primeiro (são as que o envio pede agora); com muitas, a busca.
  const b = semAcento(busca);
  const ordem = (f: Funcao) => (f.emAdmissao ? 0 : 1);
  const visiveis = [...dados.dados.funcoes].sort((a, c) => ordem(a) - ordem(c)).filter((f) => !b || semAcento(`${f.nome} ${f.nomeCargo ?? ''} ${f.cbo ?? ''}`).includes(b));

  return (
    <Gaveta
      titulo="Os dados que só a contabilidade tem"
      aoFechar={aoFechar}
      media
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            {so ? 'Fechar' : 'Voltar'}
          </Button>
          {!so && (
            <Button type="button" disabled={gravando || !pendentes || (tentou && algumErro)} onClick={() => void salvar()}>
              {gravando ? 'Salvando…' : 'Salvar os dados'}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-5 text-sm">
        <p className="m-0">
          A contabilidade da loja tem estes dados. O CNPJ pode ter letras (o CNPJ novo da Receita). A matrícula de cada pessoa a contabilidade informa na admissão dela.
          {so && ' Só o presidente muda estes dados.'}
        </p>

        <section className="space-y-1" aria-labelledby="esocial-dados-sindicato">
          <h3 id="esocial-dados-sindicato" className="m-0 font-display text-base font-bold">
            Sindicato
          </h3>
          <label htmlFor="esocial-cnpj-sindicato" className="block font-semibold">
            CNPJ do sindicato da categoria
          </label>
          <Input
            id="esocial-cnpj-sindicato"
            className="max-w-xs font-mono"
            value={sindicato}
            disabled={so}
            autoComplete="off"
            maxLength={18}
            aria-invalid={tentou && erroSindicato ? true : undefined}
            onChange={(e) => setSindicato(mascaraCnpj(e.target.value))}
          />
          {tentou && erroSindicato && <p className="m-0 text-xs font-semibold text-destructive">{erroSindicato}</p>}
        </section>

        <section className="space-y-2" aria-labelledby="esocial-dados-lojas">
          <h3 id="esocial-dados-lojas" className="m-0 font-display text-base font-bold">
            O estabelecimento de cada loja
          </h3>
          {dados.dados.lojas.length === 0 && <p className={`m-0 ${texto2}`}>Nenhuma loja cadastrada.</p>}
          {dados.dados.lojas.map((l) => {
            const erro = tentou ? erroLoja(l.unidadeId) : '';
            return (
              <div key={l.unidadeId} className="space-y-1">
                <label htmlFor={`esocial-cnpj-loja-${l.unidadeId}`} className="block font-semibold">
                  CNPJ da loja {l.nome}
                </label>
                <Input
                  id={`esocial-cnpj-loja-${l.unidadeId}`}
                  className="max-w-xs font-mono"
                  value={lojas[l.unidadeId] ?? ''}
                  disabled={so}
                  autoComplete="off"
                  maxLength={18}
                  aria-invalid={erro ? true : undefined}
                  onChange={(e) => setLojas((x) => ({ ...x, [l.unidadeId]: mascaraCnpj(e.target.value) }))}
                />
                {erro && <p className="m-0 text-xs font-semibold text-destructive">{erro}</p>}
              </div>
            );
          })}
        </section>

        <section className="space-y-2" aria-labelledby="esocial-dados-funcoes">
          <h3 id="esocial-dados-funcoes" className="m-0 font-display text-base font-bold">
            O cargo e o CBO de cada função
          </h3>
          <p className={`m-0 text-xs ${texto2}`}>O CBO é o código da ocupação, da tabela do Ministério do Trabalho (6 números). O nome do cargo vai como a contabilidade registra.</p>
          {dados.dados.funcoes.length > 8 && <FiltroBusca id="esocial-busca-funcao" valor={busca} aoMudar={setBusca} placeholder="Digite parte do nome da função" />}
          {dados.dados.funcoes.length === 0 && <p className={`m-0 ${texto2}`}>Nenhuma função cadastrada.</p>}
          {visiveis.length === 0 && dados.dados.funcoes.length > 0 && <p className={`m-0 ${texto2}`}>Nenhuma função com esse nome.</p>}
          <ul className="m-0 list-none space-y-2 p-0">
            {visiveis.map((f) => {
              const v = funcoes[f.funcaoId] ?? { cbo: '', cargo: '' };
              const erro = tentou ? erroFuncao(f.funcaoId) : '';
              const idCbo = `esocial-cbo-${f.funcaoId}`;
              const idCargo = `esocial-cargo-${f.funcaoId}`;
              return (
                <li key={f.funcaoId} className="space-y-2 rounded-lg border border-border p-3">
                  <p className="m-0 flex flex-wrap items-center gap-2">
                    <b>{f.nome}</b>
                    {f.emAdmissao && <Selo tom="info">Em admissão</Selo>}
                  </p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-[8rem_minmax(0,1fr)]">
                    <div className="space-y-1">
                      <label htmlFor={idCbo} className="block text-xs font-semibold">
                        CBO
                      </label>
                      <Input
                        id={idCbo}
                        className="font-mono"
                        inputMode="numeric"
                        value={v.cbo}
                        disabled={so}
                        autoComplete="off"
                        maxLength={7}
                        aria-invalid={erro ? true : undefined}
                        onChange={(e) => setFuncoes((x) => ({ ...x, [f.funcaoId]: { ...v, cbo: e.target.value.replace(/[^\d-]/g, '') } }))}
                      />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <label htmlFor={idCargo} className="block text-xs font-semibold">
                        Nome do cargo
                      </label>
                      <Input
                        id={idCargo}
                        value={v.cargo}
                        disabled={so}
                        autoComplete="off"
                        maxLength={100}
                        aria-invalid={erro ? true : undefined}
                        onChange={(e) => setFuncoes((x) => ({ ...x, [f.funcaoId]: { ...v, cargo: e.target.value } }))}
                      />
                    </div>
                  </div>
                  {erro && <p className="m-0 text-xs font-semibold text-destructive">{erro}</p>}
                </li>
              );
            })}
          </ul>
        </section>
        {!so && pendentes > 0 && (
          <p className="m-0 text-xs font-semibold" role="status">
            {pendentes === 1 ? '1 grupo alterado, ainda não salvo.' : `${pendentes} grupos alterados, ainda não salvos.`}
          </p>
        )}
      </div>
    </Gaveta>
  );
}
