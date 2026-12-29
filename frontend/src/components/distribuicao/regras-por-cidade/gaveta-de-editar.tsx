'use client';

import { useId, useState } from 'react';
import { distApi } from '@/lib/api';
import { Gaveta } from '@/components/ui/sobreposto';
import { CAMPO, LinkDeFora, NEUTRO, PRIMARIO, mensagemDe, plural } from '../vigia-codigo/comum';
import { type Abrangencia, type OpcoesDaRegra, type RegraAberta, type TipoDePrazo, MESES, PRAZOS } from './comum';

// "Nova regra" e "Editar" (no protótipo, "a gaveta de criar regra segue o modelo da de conferir"). O papel e o lugar só se
// escolhem ao criar: outro papel ou outro lugar é outra regra. Na edição vai só o que mudou (o ausente mantém, V16), com a
// `versao` que a gaveta leu; mudou o prazo ou a norma, a conferência antiga deixa de valer — a tela avisa antes de gravar.

const CODIGOS_DO_IBGE = 'https://www.ibge.gov.br/explica/codigos-dos-municipios.php';

type Campos = {
  tipo: string;
  abrangencia: Abrangencia;
  uf: string;
  municipio: string;
  codigoMunicipio: string;
  prazoTipo: TipoDePrazo;
  prazoMeses: string;
  prazoDia: string;
  prazoMes: string;
  prazoTexto: string;
  folgaDias: string;
  norma: string;
  normaUrl: string;
  observacao: string;
};

const NOVA: Campos = {
  tipo: '',
  abrangencia: 'cidade',
  uf: '',
  municipio: '',
  codigoMunicipio: '',
  prazoTipo: 'meses',
  prazoMeses: '',
  prazoDia: '',
  prazoMes: '',
  prazoTexto: '',
  folgaDias: '',
  norma: '',
  normaUrl: '',
  observacao: '',
};

const t = (v: string | number | null) => (v === null ? '' : String(v));
const daRegra = (r: RegraAberta): Campos => ({
  tipo: r.tipo,
  abrangencia: r.abrangencia,
  uf: r.uf ?? '',
  municipio: r.municipio ?? '',
  codigoMunicipio: t(r.codigoMunicipio),
  prazoTipo: r.prazoTipo,
  prazoMeses: t(r.prazoMeses),
  prazoDia: t(r.prazoDia),
  prazoMes: t(r.prazoMes),
  prazoTexto: t(r.prazoTexto),
  folgaDias: t(r.folgaDias),
  norma: r.norma,
  normaUrl: r.normaUrl ?? '',
  observacao: r.observacao ?? '',
});

/** Só os campos do tipo de prazo escolhido: o servidor recusa o resto e a comparação do "mudou" fica honesta. */
function prazoDe(c: Campos): Record<string, string | number | null> {
  const n = (v: string) => (v.trim() ? Number(v.trim()) : null);
  if (c.prazoTipo === 'meses') return { prazoTipo: c.prazoTipo, prazoMeses: n(c.prazoMeses) };
  if (c.prazoTipo === 'dia_fixo') return { prazoTipo: c.prazoTipo, prazoDia: n(c.prazoDia), prazoMes: n(c.prazoMes) };
  if (c.prazoTipo === 'ultimo_dia_util') return { prazoTipo: c.prazoTipo, prazoMes: n(c.prazoMes) };
  if (c.prazoTipo === 'texto') return { prazoTipo: c.prazoTipo, prazoTexto: c.prazoTexto.trim() };
  return { prazoTipo: c.prazoTipo };
}
const mesmoPrazo = (a: Campos, b: Campos) => JSON.stringify(prazoDe(a)) === JSON.stringify(prazoDe(b));
const soNumeros = (v: string, max: number) => v.replace(/\D/g, '').slice(0, max);

/** O que falta para gravar, na ordem dos campos (o servidor confere tudo de novo). */
function oQueFalta(c: Campos, nova: boolean, contato: boolean): string {
  if (nova) {
    if (!c.tipo) return 'Escolha que papel é.';
    if (c.abrangencia !== 'brasil' && !c.uf) return 'Escolha o estado.';
    if (c.abrangencia === 'cidade' && !c.municipio.trim()) return 'Escreva o nome da cidade.';
    if (c.abrangencia === 'cidade' && !/^\d{7}$/.test(c.codigoMunicipio)) return 'O código da cidade no IBGE tem 7 números.';
  }
  if (contato) {
    if (!/\d{3}/.test(c.prazoTexto.replace(/[\s().-]/g, ''))) return 'Escreva o telefone, com o DDD quando houver.';
    if (c.norma.trim().length < 3) return 'Escreva de onde o telefone saiu.';
    return c.normaUrl.trim() && !/^https:\/\/\S+$/.test(c.normaUrl.trim()) ? 'O endereço da página começa por https://.' : '';
  }
  if (c.prazoTipo === 'meses' && !Number(c.prazoMeses)) return 'Diga de quantos em quantos meses.';
  if (c.prazoTipo === 'dia_fixo' && (!Number(c.prazoDia) || !c.prazoMes)) return 'Escolha o dia e o mês.';
  if (c.prazoTipo === 'ultimo_dia_util' && !c.prazoMes) return 'Escolha o mês.';
  if (c.prazoTipo === 'texto' && c.prazoTexto.trim().length < 3) return 'Escreva o prazo em palavras.';
  if (c.norma.trim().length < 3) return 'Escreva qual é a norma.';
  if (c.normaUrl.trim() && !/^https:\/\/\S+$/.test(c.normaUrl.trim())) return 'O endereço da norma começa por https://.';
  return '';
}

export function GavetaDeEditarRegra({
  regra,
  opcoes,
  aoFechar,
  aoGravar,
  aoReler,
}: {
  /** Ausente = "Nova regra". */
  regra?: RegraAberta;
  opcoes: OpcoesDaRegra;
  aoFechar: () => void;
  aoGravar: (r: RegraAberta, aviso: string) => void;
  /** Outra pessoa mudou a regra: abrir de novo como ela está agora. */
  aoReler: () => void;
}) {
  const nova = !regra;
  const antes = regra ? daRegra(regra) : NOVA;
  const [c, setC] = useState<Campos>(antes);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const [mudouNoMeio, setMudouNoMeio] = useState(false);
  const id = useId();
  const mudar = (parte: Partial<Campos>) => {
    setErro('');
    setC((x) => ({ ...x, ...parte }));
  };

  const tipo = opcoes.tipos.find((x) => x.tipo === c.tipo);
  // O telefone de um órgão da cidade mora na mesma tabela: o número vai no lugar do prazo em palavras, e não há folga.
  const contato = regra ? regra.contato === true : tipo?.contato === true;
  const escolherOTipo = (qual: string) => {
    const vira = opcoes.tipos.find((x) => x.tipo === qual)?.contato === true;
    if (vira === contato) return mudar({ tipo: qual });
    mudar({ tipo: qual, prazoTipo: vira ? 'texto' : NOVA.prazoTipo, prazoTexto: '', folgaDias: '' });
  };
  const mudouOPrazo = !mesmoPrazo(antes, c);
  const mudouANorma = antes.norma !== c.norma.trim();
  const mudancas: Record<string, unknown> = {};
  if (mudouOPrazo) Object.assign(mudancas, prazoDe(c));
  if (mudouANorma) mudancas.norma = c.norma.trim();
  if (antes.normaUrl !== c.normaUrl.trim()) mudancas.normaUrl = c.normaUrl.trim();
  if (antes.folgaDias !== c.folgaDias) mudancas.folgaDias = c.folgaDias ? Number(c.folgaDias) : null;
  if (antes.observacao !== c.observacao.trim()) mudancas.observacao = c.observacao.trim();
  const nadaMudou = !nova && Object.keys(mudancas).length === 0;
  const perdeAConferencia = !!regra?.conferidaEm && (mudouOPrazo || mudouANorma);

  async function gravar(e: React.FormEvent) {
    e.preventDefault();
    if (ocupado || nadaMudou) return;
    const falta = oQueFalta(c, nova, contato);
    if (falta) {
      setErro(falta);
      return;
    }
    setOcupado(true);
    setErro('');
    setMudouNoMeio(false);
    try {
      if (regra) {
        const r = (await distApi.mudarRegra(regra.id, { versao: regra.versao, ...mudancas })) as RegraAberta;
        const faltaConferir = contato ? 'Telefone mudado. Falta conferir: até lá, ele não aparece para as lojas.' : 'Regra mudada. Falta conferir a norma: até lá, ela não entra na conta das lojas.';
        aoGravar(r, perdeAConferencia ? faltaConferir : contato ? 'Telefone mudado.' : 'Regra mudada.');
      } else {
        const corpo: Record<string, unknown> = { tipo: c.tipo, abrangencia: c.abrangencia, ...prazoDe(c), norma: c.norma.trim() };
        if (c.abrangencia !== 'brasil') corpo.uf = c.uf;
        if (c.abrangencia === 'cidade') Object.assign(corpo, { municipio: c.municipio.trim(), codigoMunicipio: Number(c.codigoMunicipio) });
        if (c.folgaDias) corpo.folgaDias = Number(c.folgaDias);
        if (c.normaUrl.trim()) corpo.normaUrl = c.normaUrl.trim();
        if (c.observacao.trim()) corpo.observacao = c.observacao.trim();
        const r = (await distApi.criarRegra(corpo)) as RegraAberta;
        aoGravar(r, contato ? 'Telefone guardado. Falta conferir: até lá, ele não aparece para as lojas.' : 'Regra criada. Falta conferir a norma: até lá, ela não entra na conta das lojas.');
      }
    } catch (err) {
      setErro(mensagemDe(err, 'Não consegui gravar a regra.'));
      setMudouNoMeio(!!regra && (err as { status?: number })?.status === 409);
      setOcupado(false);
    }
  }

  const rotulo = 'mb-1 block text-xs text-slate-300';
  const dica = 'mt-1 text-xs text-slate-400';

  return (
    <Gaveta
      titulo={nova ? 'Nova regra' : `Editar · ${regra.papel}`}
      aoFechar={aoFechar}
      rodape={
        <>
          <button type="button" className={NEUTRO} disabled={ocupado} onClick={aoFechar}>
            Cancelar
          </button>
          <button type="submit" form={`${id}-form`} className={PRIMARIO} disabled={ocupado || nadaMudou}>
            {ocupado ? 'Gravando…' : nova ? 'Criar regra' : 'Salvar regra'}
          </button>
        </>
      }
    >
      <form id={`${id}-form`} onSubmit={gravar} className="space-y-4 text-sm" noValidate>
        {nova ? (
          <>
            <div>
              <label htmlFor={`${id}-tipo`} className={rotulo}>
                Papel
              </label>
              <select id={`${id}-tipo`} value={c.tipo} onChange={(e) => escolherOTipo(e.target.value)} className={CAMPO} data-foco-inicial>
                <option value="">Escolha</option>
                {opcoes.tipos.map((x) => (
                  <option key={x.tipo} value={x.tipo}>
                    {x.nome}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor={`${id}-onde`} className={rotulo}>
                  Onde vale
                </label>
                <select id={`${id}-onde`} value={c.abrangencia} onChange={(e) => mudar({ abrangencia: e.target.value as Abrangencia })} className={CAMPO}>
                  <option value="cidade">Uma cidade</option>
                  <option value="estado">Um estado inteiro</option>
                  <option value="brasil">O Brasil inteiro</option>
                </select>
              </div>
              {c.abrangencia !== 'brasil' && (
                <div>
                  <label htmlFor={`${id}-uf`} className={rotulo}>
                    Estado
                  </label>
                  <select id={`${id}-uf`} value={c.uf} onChange={(e) => mudar({ uf: e.target.value })} className={CAMPO}>
                    <option value="">Escolha</option>
                    {opcoes.ufs.map((x) => (
                      <option key={x.uf} value={x.uf}>
                        {x.nome}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {c.abrangencia === 'cidade' && (
                <>
                  <div>
                    <label htmlFor={`${id}-cidade`} className={rotulo}>
                      Cidade
                    </label>
                    <input id={`${id}-cidade`} value={c.municipio} onChange={(e) => mudar({ municipio: e.target.value })} maxLength={80} autoComplete="off" className={CAMPO} />
                  </div>
                  <div>
                    <label htmlFor={`${id}-codigo`} className={rotulo}>
                      Código da cidade no IBGE
                    </label>
                    <input
                      id={`${id}-codigo`}
                      inputMode="numeric"
                      value={c.codigoMunicipio}
                      onChange={(e) => mudar({ codigoMunicipio: soNumeros(e.target.value, 7) })}
                      autoComplete="off"
                      aria-describedby={`${id}-codigo-dica`}
                      className={`${CAMPO} font-mono`}
                    />
                    <p id={`${id}-codigo-dica`} className={dica}>
                      São 7 números. <LinkDeFora href={CODIGOS_DO_IBGE}>Achar no site do IBGE ↗</LinkDeFora>
                    </p>
                  </div>
                </>
              )}
            </div>
          </>
        ) : (
          <p className="text-slate-300">
            {regra.onde}. <span className="text-xs text-slate-400">Outro papel ou outro lugar é outra regra.</span>
          </p>
        )}

        {contato ? (
          <div>
            <label htmlFor={`${id}-telefone`} className={rotulo}>
              Telefone
            </label>
            <input
              id={`${id}-telefone`}
              value={c.prazoTexto}
              onChange={(e) => mudar({ prazoTexto: e.target.value })}
              maxLength={40}
              autoComplete="off"
              aria-describedby={`${id}-telefone-dica`}
              className={`${CAMPO} font-mono`}
            />
            <p id={`${id}-telefone-dica`} className={dica}>
              Com o DDD quando houver. Números curtos, como o da prefeitura, também valem.
            </p>
          </div>
        ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor={`${id}-prazo`} className={rotulo}>
              Prazo
            </label>
            <select id={`${id}-prazo`} value={c.prazoTipo} onChange={(e) => mudar({ prazoTipo: e.target.value as TipoDePrazo })} className={CAMPO}>
              {PRAZOS.map(([v, r]) => (
                <option key={v} value={v}>
                  {r}
                </option>
              ))}
            </select>
          </div>
          {c.prazoTipo === 'meses' && (
            <div>
              <label htmlFor={`${id}-meses`} className={rotulo}>
                De quantos em quantos meses
              </label>
              <input id={`${id}-meses`} inputMode="numeric" value={c.prazoMeses} onChange={(e) => mudar({ prazoMeses: soNumeros(e.target.value, 3) })} autoComplete="off" className={`${CAMPO} font-mono`} />
            </div>
          )}
          {c.prazoTipo === 'dia_fixo' && (
            <div>
              <label htmlFor={`${id}-dia`} className={rotulo}>
                Dia
              </label>
              <input id={`${id}-dia`} inputMode="numeric" value={c.prazoDia} onChange={(e) => mudar({ prazoDia: soNumeros(e.target.value, 2) })} autoComplete="off" className={`${CAMPO} font-mono`} />
            </div>
          )}
          {(c.prazoTipo === 'dia_fixo' || c.prazoTipo === 'ultimo_dia_util') && (
            <div>
              <label htmlFor={`${id}-mes`} className={rotulo}>
                Mês
              </label>
              <select id={`${id}-mes`} value={c.prazoMes} onChange={(e) => mudar({ prazoMes: e.target.value })} className={CAMPO}>
                <option value="">Escolha</option>
                {MESES.map((m, i) => (
                  <option key={m} value={String(i + 1)}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          )}
          {c.prazoTipo === 'texto' && (
            <div className="sm:col-span-2">
              <label htmlFor={`${id}-texto`} className={rotulo}>
                O prazo em palavras
              </label>
              <input id={`${id}-texto`} value={c.prazoTexto} onChange={(e) => mudar({ prazoTexto: e.target.value })} maxLength={160} autoComplete="off" className={CAMPO} />
            </div>
          )}
          <div className={c.prazoTipo === 'meses' || c.prazoTipo === 'ultimo_dia_util' ? undefined : 'sm:col-span-2'}>
            <label htmlFor={`${id}-folga`} className={rotulo}>
              Folga sugerida, em dias
            </label>
            <input
              id={`${id}-folga`}
              inputMode="numeric"
              value={c.folgaDias}
              onChange={(e) => mudar({ folgaDias: soNumeros(e.target.value, 3) })}
              autoComplete="off"
              aria-describedby={`${id}-folga-dica`}
              className={`${CAMPO} font-mono`}
            />
            <p id={`${id}-folga-dica`} className={dica}>
              {tipo?.folga ? `Em branco, vale a do papel: ${plural(tipo.folga, 'dia', 'dias')}.` : 'Em branco, vale a do papel.'} A loja muda a dela quando quiser.
            </p>
          </div>
        </div>
        )}

        <div>
          <label htmlFor={`${id}-norma`} className={rotulo}>
            {contato ? 'De onde saiu' : 'Norma'}
          </label>
          <input id={`${id}-norma`} value={c.norma} onChange={(e) => mudar({ norma: e.target.value })} maxLength={300} autoComplete="off" className={CAMPO} />
        </div>
        <div>
          <label htmlFor={`${id}-url`} className={rotulo}>
            {contato ? 'Endereço da página oficial (opcional)' : 'Endereço oficial da norma (opcional)'}
          </label>
          <input
            id={`${id}-url`}
            type="url"
            inputMode="url"
            value={c.normaUrl}
            onChange={(e) => mudar({ normaUrl: e.target.value })}
            maxLength={500}
            placeholder="https://"
            autoComplete="off"
            aria-describedby={`${id}-url-dica`}
            className={CAMPO}
          />
          <p id={`${id}-url-dica`} className={dica}>
            Só site oficial. A loja vê este endereço; o Regem não abre a página sozinho.
          </p>
        </div>
        <div>
          <label htmlFor={`${id}-obs`} className={rotulo}>
            O que a loja lê junto (opcional)
          </label>
          <textarea id={`${id}-obs`} value={c.observacao} onChange={(e) => mudar({ observacao: e.target.value })} maxLength={1000} rows={3} className={`${CAMPO} py-2`} />
        </div>

        {perdeAConferencia && (
          <p className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-amber-100" role="status">
            {contato
              ? 'Ao mudar o telefone ou de onde ele saiu, a conferência antiga deixa de valer, e ele some das lojas até alguém conferir.'
              : 'Ao mudar o prazo ou a norma, a conferência antiga deixa de valer. A regra volta para "A confirmar" e sai da conta das lojas até alguém conferir.'}
          </p>
        )}
        {erro && (
          <div className="space-y-2" role="alert">
            <p className="text-red-300">{erro}</p>
            {mudouNoMeio && (
              <button type="button" className={NEUTRO} onClick={aoReler}>
                Ver como está agora
              </button>
            )}
          </div>
        )}
      </form>
    </Gaveta>
  );
}
