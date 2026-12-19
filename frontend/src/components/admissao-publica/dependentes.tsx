'use client';

import { mascaraCpf } from '@/lib/br';
import { CLASSE_DO_CAMPO, Campo, Marcar, descritoPor } from './campos';
import { TIPOS_DE_DEPENDENTE, dependenteVazio, type DependenteNoFormulario, type Erros, type Formulario } from './estado-do-formulario';

// Os dependentes do S-2200 (`dependente`): quem é (Tabela 07 — cônjuge, filho ou enteado, ou outra pessoa com a descrição),
// o nome, o nascimento, o CPF (opcional aqui; a contabilidade confere) e as três respostas que o eSocial pede. Os ids dos
// campos levam a chave de cada dependente (V101: rótulo ligado também dentro da lista).

export function DependentesDoLink({ f, mudar, erros, hoje }: { f: Formulario; mudar: (p: Partial<Formulario>) => void; erros: Erros; hoje: string }) {
  const lista = f.dependentes.length ? f.dependentes : [];
  const trocar = (chave: number, p: Partial<DependenteNoFormulario>) =>
    mudar({ dependentes: f.dependentes.map((d) => (d.chave === chave ? { ...d, ...p } : d)) });
  const proximaChave = () => f.dependentes.reduce((m, d) => Math.max(m, d.chave), 0) + 1;

  return (
    <div className="grid gap-3">
      {lista.map((d, i) => {
        const onde = `dependentes.${i}`;
        const id = `ad-dep-${d.chave}`;
        return (
          <div key={d.chave} className="grid gap-3 rounded-lg bg-muted/40 p-3" role="group" aria-labelledby={`${id}-titulo`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p id={`${id}-titulo`} className="font-semibold">
                Dependente {i + 1}
              </p>
              <button
                type="button"
                className="min-h-11 rounded-lg border border-border bg-card px-3 text-sm font-semibold"
                onClick={() => mudar({ dependentes: f.dependentes.filter((x) => x.chave !== d.chave) })}
              >
                Tirar
              </button>
            </div>
            <Campo id={`${id}-tipo`} campo={`${onde}.tipo`} rotulo="Quem é" erro={erros[`${onde}.tipo`]}>
              <select
                id={`${id}-tipo`}
                className={CLASSE_DO_CAMPO}
                value={d.tipo}
                onChange={(e) => trocar(d.chave, { tipo: e.target.value as DependenteNoFormulario['tipo'] })}
                aria-invalid={erros[`${onde}.tipo`] ? true : undefined}
              >
                <option value="">Escolha</option>
                {TIPOS_DE_DEPENDENTE.map(([v, r]) => (
                  <option key={v} value={v}>
                    {r}
                  </option>
                ))}
              </select>
            </Campo>
            {d.tipo === '99' && (
              <Campo id={`${id}-descricao`} campo={`${onde}.descricao`} rotulo="Quem é essa pessoa para você" erro={erros[`${onde}.descricao`]}>
                <input
                  id={`${id}-descricao`}
                  className={CLASSE_DO_CAMPO}
                  autoComplete="off"
                  maxLength={30}
                  value={d.descricao}
                  onChange={(e) => trocar(d.chave, { descricao: e.target.value })}
                  aria-invalid={erros[`${onde}.descricao`] ? true : undefined}
                />
              </Campo>
            )}
            <Campo id={`${id}-nome`} campo={`${onde}.nome`} rotulo="Nome" erro={erros[`${onde}.nome`]}>
              <input
                id={`${id}-nome`}
                className={CLASSE_DO_CAMPO}
                autoComplete="off"
                maxLength={70}
                value={d.nome}
                onChange={(e) => trocar(d.chave, { nome: e.target.value })}
                aria-invalid={erros[`${onde}.nome`] ? true : undefined}
              />
            </Campo>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Campo id={`${id}-nascimento`} campo={`${onde}.nascimento`} rotulo="Nascimento" erro={erros[`${onde}.nascimento`]}>
                <input
                  id={`${id}-nascimento`}
                  type="date"
                  className={CLASSE_DO_CAMPO}
                  autoComplete="off"
                  min="1900-01-01"
                  max={hoje}
                  value={d.nascimento}
                  onChange={(e) => trocar(d.chave, { nascimento: e.target.value })}
                  aria-invalid={erros[`${onde}.nascimento`] ? true : undefined}
                />
              </Campo>
              <Campo id={`${id}-cpf`} campo={`${onde}.cpf`} rotulo="CPF" opcional erro={erros[`${onde}.cpf`]}>
                <input
                  id={`${id}-cpf`}
                  className={`${CLASSE_DO_CAMPO} font-mono`}
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={14}
                  value={d.cpf}
                  onChange={(e) => trocar(d.chave, { cpf: mascaraCpf(e.target.value) })}
                  aria-invalid={erros[`${onde}.cpf`] ? true : undefined}
                  aria-describedby={descritoPor(`${id}-cpf`, false, erros[`${onde}.cpf`])}
                />
              </Campo>
            </div>
            <div className="grid">
              <Marcar id={`${id}-irrf`} marcado={d.irrf} aoMudar={(v) => trocar(d.chave, { irrf: v })}>
                Conta como dependente no imposto de renda
              </Marcar>
              <Marcar id={`${id}-sf`} marcado={d.salarioFamilia} aoMudar={(v) => trocar(d.chave, { salarioFamilia: v })}>
                Recebe salário-família por ele(a)
              </Marcar>
              <Marcar id={`${id}-incapaz`} marcado={d.incapaz} aoMudar={(v) => trocar(d.chave, { incapaz: v })}>
                Tem incapacidade física ou mental para o trabalho
              </Marcar>
            </div>
          </div>
        );
      })}
      <div>
        <button
          type="button"
          className="min-h-11 rounded-lg border border-border bg-card px-4 text-sm font-semibold"
          onClick={() => mudar({ dependentes: [...f.dependentes, dependenteVazio(proximaChave())] })}
        >
          ＋ {lista.length ? 'Outro dependente' : 'Pôr um dependente'}
        </button>
      </div>
    </div>
  );
}
