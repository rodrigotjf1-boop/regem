'use client';

import { useRef, useState } from 'react';
import { mascaraCep, mascaraCpf, mascaraPis } from '@/lib/br';
import { buscarCep } from '@/lib/geo';
import { CLASSE_DO_CAMPO, Campo, Erro, Marcar, Opcoes, descritoPor } from './campos';
import { DependentesDoLink } from './dependentes';
import {
  DEFICIENCIAS,
  ESCOLARIDADES,
  ESTADOS_CIVIS,
  MEIOS_DO_VT,
  QUANTAS_CONDUCOES,
  RACAS,
  TEMPOS_ATE_A_LOJA,
  VOLTA_A_NOITE,
  dependenteVazio,
  type Erros,
  type Formulario,
  type SimOuNao,
} from './estado-do-formulario';

// Passo 1 — "Seus dados para o registro" (protótipo, linhas 2643–2688): os dados que o eSocial pede no S-2200, o endereço
// pelo CEP (o código da cidade do IBGE vem dele — sem ele, "Confira o CEP"), a deficiência e os dependentes ("Não tenho /
// Tenho" abre os campos) e, no fim, o vale-transporte (divergência da especificação: o protótipo não o tinha no link; o
// contrato diz os meios que a pessoa marcou). Nada fica guardado no aparelho: os campos levam `autoComplete="off"`.

export type PropsDoPasso = { f: Formulario; mudar: (p: Partial<Formulario>) => void; erros: Erros; hoje: string };

export function PassoDados({ f, mudar, erros, hoje, pedeConducao = false }: PropsDoPasso & { pedeConducao?: boolean }) {
  const [buscando, setBuscando] = useState(false);
  const vez = useRef(0);

  // O CEP com 8 números busca o endereço; só a resposta da busca mais nova vale (V64).
  const mudarCep = async (bruto: string) => {
    const cep = mascaraCep(bruto);
    const digitos = cep.replace(/\D/g, '');
    const n = ++vez.current;
    if (digitos.length !== 8) {
      mudar({ cep, ibge: '', cidade: '', uf: '' });
      setBuscando(false);
      return;
    }
    // A cidade do CEP de antes sai já: o "Continuar" no meio da busca não leva o código da cidade de outro CEP.
    mudar({ cep, ibge: '', cidade: '', uf: '' });
    setBuscando(true);
    const d = await buscarCep(digitos);
    if (n !== vez.current) return;
    setBuscando(false);
    if (!d || !d.ibge) {
      mudar({ cep, ibge: '', cidade: '', uf: '' });
      return;
    }
    mudar({
      cep,
      ibge: d.ibge,
      cidade: d.cidade,
      uf: d.uf,
      ...(d.logradouro ? { logradouro: d.logradouro } : {}),
      ...(d.bairro ? { bairro: d.bairro } : {}),
    });
  };

  const cepSemCidade = f.cep.replace(/\D/g, '').length === 8 && !buscando && !f.ibge;
  const erroDoCep = erros['endereco.cep'] ?? (cepSemCidade ? 'Confira o CEP: não achei a cidade dele.' : undefined);

  return (
    <div className="grid gap-4">
      <p className="text-sm text-foreground/75">
        São os dados que o eSocial, o sistema do governo que recebe o registro do empregado, pede. Só o presidente e a gerência
        da loja veem.
      </p>

      <Campo id="ad-cpf" campo="cpf" rotulo="CPF" erro={erros.cpf}>
        <input
          id="ad-cpf"
          className={`${CLASSE_DO_CAMPO} font-mono`}
          inputMode="numeric"
          autoComplete="off"
          maxLength={14}
          value={f.cpf}
          onChange={(e) => mudar({ cpf: mascaraCpf(e.target.value) })}
          aria-invalid={erros.cpf ? true : undefined}
          aria-describedby={descritoPor('ad-cpf', false, erros.cpf)}
        />
      </Campo>

      {/* O PIS (frente 3 da contratação): opcional — o servidor o exige só quando o relógio de ponto da loja pede (REP-C da
          Portaria 1.510) e aponta este campo na recusa. */}
      <Campo id="ad-pis" campo="pis" rotulo="PIS (se você souber)" dica="O número do PIS, do PASEP ou do NIS, com 11 números." erro={erros.pis}>
        <input
          id="ad-pis"
          className={`${CLASSE_DO_CAMPO} font-mono`}
          inputMode="numeric"
          autoComplete="off"
          maxLength={14}
          value={f.pis}
          onChange={(e) => mudar({ pis: mascaraPis(e.target.value) })}
          aria-invalid={erros.pis ? true : undefined}
          aria-describedby={descritoPor('ad-pis', true, erros.pis)}
        />
      </Campo>

      <Campo id="ad-nome" campo="nomeCivil" rotulo="Nome civil" dica="Como está no documento." erro={erros.nomeCivil}>
        <input
          id="ad-nome"
          className={CLASSE_DO_CAMPO}
          autoComplete="off"
          maxLength={70}
          value={f.nomeCivil}
          onChange={(e) => mudar({ nomeCivil: e.target.value })}
          aria-invalid={erros.nomeCivil ? true : undefined}
          aria-describedby={descritoPor('ad-nome', true, erros.nomeCivil)}
        />
      </Campo>

      <Campo id="ad-nome-social" campo="nomeSocial" rotulo="Nome social (só se você quiser)" erro={erros.nomeSocial}>
        <input
          id="ad-nome-social"
          className={CLASSE_DO_CAMPO}
          autoComplete="off"
          maxLength={70}
          value={f.nomeSocial}
          onChange={(e) => mudar({ nomeSocial: e.target.value })}
          aria-invalid={erros.nomeSocial ? true : undefined}
          aria-describedby={descritoPor('ad-nome-social', false, erros.nomeSocial)}
        />
      </Campo>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Opcoes
          nome="ad-sexo"
          campo="sexo"
          legenda="Sexo"
          opcoes={[
            ['F', 'Feminino'],
            ['M', 'Masculino'],
          ]}
          valor={f.sexo}
          aoMudar={(v) => mudar({ sexo: v as Formulario['sexo'] })}
          erro={erros.sexo}
        />
        <Campo id="ad-nascimento" campo="nascimento" rotulo="Nascimento" erro={erros.nascimento}>
          <input
            id="ad-nascimento"
            type="date"
            className={CLASSE_DO_CAMPO}
            autoComplete="off"
            min="1900-01-01"
            max={hoje}
            value={f.nascimento}
            onChange={(e) => mudar({ nascimento: e.target.value })}
            aria-invalid={erros.nascimento ? true : undefined}
            aria-describedby={descritoPor('ad-nascimento', false, erros.nascimento)}
          />
        </Campo>
      </div>

      <Campo
        id="ad-raca"
        campo="racaCor"
        rotulo="Raça/cor"
        dica='Autodeclarada. O eSocial não aceita "não informado". Não serve para decidir nada.'
        erro={erros.racaCor}
      >
        <select
          id="ad-raca"
          className={CLASSE_DO_CAMPO}
          value={f.racaCor}
          onChange={(e) => mudar({ racaCor: e.target.value })}
          aria-invalid={erros.racaCor ? true : undefined}
          aria-describedby={descritoPor('ad-raca', true, erros.racaCor)}
        >
          <option value="">Escolha</option>
          {RACAS.map(([v, r]) => (
            <option key={v} value={v}>
              {r}
            </option>
          ))}
        </select>
      </Campo>

      <Campo id="ad-escolaridade" campo="grauInstr" rotulo="Escolaridade" erro={erros.grauInstr}>
        <select
          id="ad-escolaridade"
          className={CLASSE_DO_CAMPO}
          value={f.grauInstr}
          onChange={(e) => mudar({ grauInstr: e.target.value })}
          aria-invalid={erros.grauInstr ? true : undefined}
          aria-describedby={descritoPor('ad-escolaridade', false, erros.grauInstr)}
        >
          <option value="">Escolha</option>
          {ESCOLARIDADES.map(([v, r]) => (
            <option key={v} value={v}>
              {r}
            </option>
          ))}
        </select>
      </Campo>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Campo id="ad-pais" campo="paisNascimento" rotulo="País de nascimento" dica="Nasceu em outro país? Fale com a loja pelo WhatsApp." erro={erros.paisNascimento}>
          <select id="ad-pais" className={CLASSE_DO_CAMPO} value="105" disabled aria-describedby={descritoPor('ad-pais', true, erros.paisNascimento)}>
            <option value="105">Brasil</option>
          </select>
        </Campo>
        <Campo id="ad-nacionalidade" campo="paisNacionalidade" rotulo="Nacionalidade" erro={erros.paisNacionalidade}>
          <select id="ad-nacionalidade" className={CLASSE_DO_CAMPO} value="105" disabled>
            <option value="105">Brasileira</option>
          </select>
        </Campo>
      </div>

      <Campo id="ad-estado-civil" campo="estadoCivil" rotulo="Estado civil" opcional erro={erros.estadoCivil}>
        <select
          id="ad-estado-civil"
          className={CLASSE_DO_CAMPO}
          value={f.estadoCivil}
          onChange={(e) => mudar({ estadoCivil: e.target.value })}
          aria-invalid={erros.estadoCivil ? true : undefined}
        >
          <option value="">Prefiro não dizer</option>
          {ESTADOS_CIVIS.map(([v, r]) => (
            <option key={v} value={v}>
              {r}
            </option>
          ))}
        </select>
      </Campo>

      <fieldset className="grid min-w-0 gap-3 rounded-lg border border-border p-3">
        <legend className="px-1 font-display text-base font-bold">Endereço</legend>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Campo
            id="ad-cep"
            campo="endereco.cep"
            rotulo="CEP"
            dica={buscando ? 'Buscando o endereço…' : undefined}
            erro={erroDoCep}
          >
            <input
              id="ad-cep"
              className={`${CLASSE_DO_CAMPO} font-mono`}
              inputMode="numeric"
              autoComplete="off"
              maxLength={9}
              value={f.cep}
              onChange={(e) => void mudarCep(e.target.value)}
              aria-invalid={erroDoCep ? true : undefined}
              aria-describedby={descritoPor('ad-cep', buscando, erroDoCep)}
            />
          </Campo>
          <Campo id="ad-numero" campo="endereco.numero" rotulo="Número" erro={erros['endereco.numero']}>
            <input
              id="ad-numero"
              className={CLASSE_DO_CAMPO}
              autoComplete="off"
              maxLength={10}
              value={f.numero}
              onChange={(e) => mudar({ numero: e.target.value })}
              aria-invalid={erros['endereco.numero'] ? true : undefined}
              aria-describedby={descritoPor('ad-numero', false, erros['endereco.numero'])}
            />
          </Campo>
        </div>
        <Campo id="ad-rua" campo="endereco.logradouro" rotulo="Rua" erro={erros['endereco.logradouro']}>
          <input
            id="ad-rua"
            className={CLASSE_DO_CAMPO}
            autoComplete="off"
            maxLength={100}
            value={f.logradouro}
            onChange={(e) => mudar({ logradouro: e.target.value })}
            aria-invalid={erros['endereco.logradouro'] ? true : undefined}
            aria-describedby={descritoPor('ad-rua', false, erros['endereco.logradouro'])}
          />
        </Campo>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Campo id="ad-complemento" campo="endereco.complemento" rotulo="Complemento" opcional erro={erros['endereco.complemento']}>
            <input
              id="ad-complemento"
              className={CLASSE_DO_CAMPO}
              autoComplete="off"
              maxLength={30}
              value={f.complemento}
              onChange={(e) => mudar({ complemento: e.target.value })}
              aria-invalid={erros['endereco.complemento'] ? true : undefined}
            />
          </Campo>
          <Campo id="ad-bairro" campo="endereco.bairro" rotulo="Bairro" opcional erro={erros['endereco.bairro']}>
            <input
              id="ad-bairro"
              className={CLASSE_DO_CAMPO}
              autoComplete="off"
              maxLength={90}
              value={f.bairro}
              onChange={(e) => mudar({ bairro: e.target.value })}
              aria-invalid={erros['endereco.bairro'] ? true : undefined}
            />
          </Campo>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_7rem]">
          <Campo id="ad-cidade" campo="endereco.cidade" rotulo="Cidade" dica="Vem do CEP." erro={erros['endereco.cidade']}>
            <input id="ad-cidade" className={CLASSE_DO_CAMPO} readOnly value={f.cidade} aria-describedby={descritoPor('ad-cidade', true, erros['endereco.cidade'])} />
          </Campo>
          <Campo id="ad-uf" campo="endereco.uf" rotulo="Estado" erro={erros['endereco.uf']}>
            <input id="ad-uf" className={CLASSE_DO_CAMPO} readOnly value={f.uf} aria-describedby={descritoPor('ad-uf', false, erros['endereco.uf'])} />
          </Campo>
        </div>
      </fieldset>

      <fieldset className="grid min-w-0 gap-3 rounded-lg border border-border p-3">
        <legend className="px-1 font-display text-base font-bold">Só se houver</legend>
        <Opcoes
          nome="ad-tem-deficiencia"
          campo="deficiencia"
          legenda="Deficiência"
          opcoes={[
            ['nao', 'Não tenho'],
            ['sim', 'Tenho'],
          ]}
          valor={f.temDeficiencia}
          aoMudar={(v) => mudar({ temDeficiencia: v as SimOuNao })}
          erro={erros.deficiencia}
        />
        {f.temDeficiencia === 'sim' && (
          <div className="grid gap-1 rounded-lg bg-muted/40 p-3" role="group" aria-label="Tipos de deficiência">
            <p className="text-sm font-semibold">Marque os tipos (pode ser mais de um)</p>
            <div className="grid grid-cols-1 sm:grid-cols-2">
              {DEFICIENCIAS.map(([v, r]) => (
                <Marcar
                  key={v}
                  id={`ad-def-${v}`}
                  marcado={f.deficiencias.includes(v)}
                  aoMudar={(m) => mudar({ deficiencias: m ? [...f.deficiencias, v] : f.deficiencias.filter((x) => x !== v) })}
                >
                  {r}
                </Marcar>
              ))}
            </div>
            <Campo id="ad-def-obs" campo="deficiencia.observacao" rotulo="Observação" opcional erro={erros['deficiencia.observacao']}>
              <input
                id="ad-def-obs"
                className={CLASSE_DO_CAMPO}
                autoComplete="off"
                maxLength={255}
                value={f.observacaoDeficiencia}
                onChange={(e) => mudar({ observacaoDeficiencia: e.target.value })}
              />
            </Campo>
          </div>
        )}

        <Opcoes
          nome="ad-tem-dependentes"
          campo="dependentes"
          legenda="Dependentes"
          opcoes={[
            ['nao', 'Não tenho'],
            ['sim', 'Tenho'],
          ]}
          valor={f.temDependentes}
          aoMudar={(v) =>
            mudar({ temDependentes: v as SimOuNao, ...(v === 'sim' && !f.dependentes.length ? { dependentes: [dependenteVazio(1)] } : {}) })
          }
          erro={erros.dependentes}
          dica="Dependentes contam no imposto de renda e no salário-família."
        />
        {f.temDependentes === 'sim' && <DependentesDoLink f={f} mudar={mudar} erros={erros} hoje={hoje} />}
      </fieldset>

      <fieldset className="grid min-w-0 gap-3 rounded-lg border border-border p-3">
        <legend className="px-1 font-display text-base font-bold">Vale-transporte</legend>
        <Opcoes
          nome="ad-vt"
          campo="vt.quer"
          legenda="Você quer o vale-transporte?"
          opcoes={[
            ['quer', 'Quero o vale'],
            ['nao', 'Não quero'],
          ]}
          valor={f.vt}
          aoMudar={(v) => mudar({ vt: v as Formulario['vt'] })}
          erro={erros['vt.quer'] ?? erros.vt}
        />
        {f.vt === 'quer' && (
          <div className="grid gap-1" role="group" aria-label="Meios de transporte" data-campo="vt.meios">
            <p className="text-sm font-semibold">Quais você usa para vir?</p>
            <div className="flex flex-wrap gap-x-4">
              {MEIOS_DO_VT.map((m, i) => (
                <Marcar
                  key={m}
                  id={`ad-vt-${i}`}
                  marcado={f.vtMeios.includes(m)}
                  aoMudar={(v) => mudar({ vtMeios: v ? [...f.vtMeios, m] : f.vtMeios.filter((x) => x !== m) })}
                  invalido={!!erros['vt.meios']}
                >
                  {m[0].toUpperCase() + m.slice(1)}
                </Marcar>
              ))}
            </div>
            <Erro id="ad-vt-meios-erro" texto={erros['vt.meios']} />
          </div>
        )}
        {f.vt === 'quer' && pedeConducao && (
          <>
            <Opcoes
              nome="ad-vt-tempo"
              campo="vt.conducao.tempo"
              legenda="Quanto tempo você leva até a loja?"
              opcoes={TEMPOS_ATE_A_LOJA}
              valor={f.vtTempo}
              aoMudar={(v) => mudar({ vtTempo: v as Formulario['vtTempo'] })}
              erro={erros['vt.conducao.tempo']}
            />
            <Opcoes
              nome="ad-vt-conducoes"
              campo="vt.conducao.conducoes"
              legenda="Quantas conduções você pega para vir?"
              opcoes={QUANTAS_CONDUCOES}
              valor={f.vtConducoes}
              aoMudar={(v) => mudar({ vtConducoes: v })}
              erro={erros['vt.conducao.conducoes']}
            />
            <Campo
              id="ad-vt-gasto"
              campo="vt.conducao.gastoCentavos"
              rotulo="Quanto você gasta por dia, para ir e voltar? (R$)"
              dica="Some todas as passagens do dia. É com este valor que a loja calcula o seu vale."
              erro={erros['vt.conducao.gastoCentavos']}
            >
              <input
                id="ad-vt-gasto"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                maxLength={12}
                placeholder="0,00"
                value={f.vtGasto}
                onChange={(e) => mudar({ vtGasto: e.target.value })}
                aria-invalid={erros['vt.conducao.gastoCentavos'] ? true : undefined}
                aria-describedby={descritoPor('ad-vt-gasto', true, erros['vt.conducao.gastoCentavos'])}
                className={CLASSE_DO_CAMPO}
              />
            </Campo>
            <Opcoes
              nome="ad-vt-volta"
              campo="vt.conducao.volta"
              legenda="Você tem transporte na volta, à noite?"
              opcoes={VOLTA_A_NOITE}
              valor={f.vtVolta}
              aoMudar={(v) => mudar({ vtVolta: v as Formulario['vtVolta'] })}
              erro={erros['vt.conducao.volta']}
            />
          </>
        )}
      </fieldset>
    </div>
  );
}
