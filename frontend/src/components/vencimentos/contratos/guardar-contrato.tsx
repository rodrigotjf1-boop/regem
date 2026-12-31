'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiContratos } from '@/lib/api-contratos-da-loja';
import type { OpcoesDeVencimentos } from '@/lib/api-vencimentos';
import {
  camposDo, corpoDeGuardar, corpoDeMudar, faltaNoForm, FORM_VAZIO, formDe, GARANTIAS, LETRAS, MESES, O_MAIOR_DIA, O_MENOR_DIA, RAMOS_DO_SERVICO, TIPOS_DE_CONTRATO, type CampoDoForm, type CampoNaTela,
  type FormDoContrato, type OpcoesDosContratos, type RamoDoServico, type TipoDeContrato,
} from '@/lib/contratos-da-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { Campo, CampoDoDia, Escolhas, ligado } from '@/components/dados-da-loja/pecas';
import { Quadro } from '@/components/conciliacao/quadro';
import { BOTAO_DO_PE, Faixa, Marca } from '@/components/financeiro/contas/pecas';
import { recadoDoPe, useTentativa } from '../fiscalizacao/pecas';
import { AsPaginas } from '../leitor/etapas-do-leitor';
import { GavetaDoLeitor } from '../leitor/gaveta-do-leitor';
import { useOPapel, type OPapelNaMao } from '../leitor/usar-o-papel';
import { ACEITA_O_ARQUIVO } from '../partes';
import { CampoDeDinheiro, CampoDePorcento, NO_ALTO, useEnvio, type DaJanela, type DoContrato } from './pecas';

// GUARDAR UM CONTRATO (CX-10): o aluguel e o seguro se fotografam, e o leitor de documentos de Vencimentos lê as datas, que a pessoa confere. Os outros se escrevem aqui, com
// o papel junto quando houver. Só o nome é obrigatório: o que falta aparece na lista como falta, nunca como "em dia".

const DO_LEITOR: Partial<Record<TipoDeContrato, string>> = { aluguel: 'aluguel', seguro: 'seguro' };
type Etapa = 'tipo' | 'como' | 'form' | 'leitor';

export function GuardarContrato({ opcoesDosPapeis, aoAbrir, aoFechar, aoMudar }: DaJanela & { opcoesDosPapeis: OpcoesDeVencimentos | null; aoAbrir: (id: string) => void }) {
  const [etapa, setEtapa] = useState<Etapa>('tipo');
  const [tipo, setTipo] = useState<TipoDeContrato | null>(null);
  const [ramo, setRamo] = useState<RamoDoServico | null>(null);
  const leitor = opcoesDosPapeis?.leitor ?? null;
  const papelDoLeitor = tipo ? DO_LEITOR[tipo] : undefined;
  const abrirEFechar = (id: string) => {
    aoFechar();
    aoAbrir(id);
  };

  if (etapa === 'leitor' && opcoesDosPapeis && leitor && papelDoLeitor)
    // O papel guardado pelo leitor já é o contrato, com o mesmo id.
    return <GavetaDoLeitor opcoes={opcoesDosPapeis} leitor={leitor} origem={{ de: 'novo', tipo: papelDoLeitor }} aoFechar={aoFechar} aoMudar={aoMudar} aoVer={abrirEFechar} />;
  if (etapa === 'form' && tipo)
    return <EscreverOContrato tipo={tipo} ramo={ramo} variasFotos={!!leitor} aoVoltar={() => setEtapa(leitor && papelDoLeitor ? 'como' : 'tipo')} aoFechar={aoFechar} aoMudar={aoMudar} aoAbrir={abrirEFechar} />;

  const seguir = () => setEtapa(leitor && papelDoLeitor ? 'como' : 'form');
  return (
    <Gaveta
      titulo="Guardar um contrato"
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        etapa === 'tipo' ? (
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Cancelar
            </Button>
            <Button type="button" className={BOTAO_DO_PE} disabled={!tipo || (tipo === 'servico' && !ramo)} onClick={seguir}>
              Continuar
            </Button>
          </>
        ) : (
          <Button type="button" variant="outline" onClick={() => setEtapa('tipo')}>
            Voltar
          </Button>
        )
      }
    >
      {etapa === 'tipo' ? (
        <div className="space-y-5 text-sm">
          <Escolhas legenda="Que contrato é este" opcoes={TIPOS_DE_CONTRATO} valor={tipo} aoMudar={setTipo} />
          {tipo === 'servico' && <Escolhas legenda="De que serviço" opcoes={RAMOS_DO_SERVICO} valor={ramo} aoMudar={setRamo} />}
        </div>
      ) : (
        <div className="space-y-4 text-sm">
          <p>Eu leio o valor, o índice, o começo, o fim, a multa e a garantia. Você confere as datas antes de guardar.</p>
          <div className="flex flex-col items-start gap-2">
            <Button type="button" className={BOTAO_DO_PE} onClick={() => setEtapa('leitor')}>
              Fotografar as páginas ou escolher um PDF
            </Button>
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setEtapa('form')}>
              Escrever os dados
            </Button>
          </div>
        </div>
      )}
    </Gaveta>
  );
}

function useOpcoes() {
  const [opcoes, setOpcoes] = useState<OpcoesDosContratos | null>(null);
  const [erro, setErro] = useState('');
  const ler = useRef(soAMaisNova()).current;
  const [vez, setVez] = useState(0);
  useEffect(() => {
    setErro('');
    void ler(() => apiContratos.opcoes(), setOpcoes, (e) => setErro(handleApiError(e, 'Não consegui ler as lojas e os fornecedores agora.')));
    return () => ler.invalidar();
  }, [ler, vez]);
  return { opcoes, erro, tentar: () => setVez((n) => n + 1) };
}

function EscreverOContrato({ tipo, ramo, variasFotos, aoVoltar, aoAbrir, aoFechar, aoMudar }: DaJanela & {
  tipo: TipoDeContrato;
  ramo: RamoDoServico | null;
  /** Só o leitor de documentos junta várias fotos num arquivo. */
  variasFotos: boolean;
  aoVoltar: () => void;
  aoAbrir: (id: string) => void;
}) {
  const base = useId();
  const campos = useRef(camposDo(tipo, ramo)).current;
  const { opcoes, erro: erroDasOpcoes, tentar: lerDeNovo } = useOpcoes();
  const [f, setF] = useState<FormDoContrato>(() => ({ ...FORM_VAZIO, ...(tipo === 'marca' ? { comQuem: 'INPI' } : {}) }));
  const [loja, setLoja] = useState<string | null>(null);
  const [lojaDoPapel, setLojaDoPapel] = useState('');
  const papel = useOPapel();
  // Um toque repetido depois de uma resposta perdida é o mesmo contrato.
  const id = useRef(uuid()).current;
  const envio = useEnvio({ aoFechar, aoMudar });
  const { caixa, tentou, tentar } = useTentativa<HTMLDivElement>();

  const umaLoja = opcoes?.lojas.length === 1 ? opcoes.lojas[0].id : null;
  /** Nulo: falta escolher. Vazio: vale para todas. */
  const deQual = umaLoja ?? loja;
  const faltaLoja = opcoes && deQual === null ? 'Diga de qual loja é.' : undefined;
  const falta = faltaNoForm(f, campos);
  const erros = tentou ? falta : {};
  const pe = recadoDoPe(tentou ? { ...falta, ...(faltaLoja ? { loja: faltaLoja } : {}) } : {}, envio.erro);

  const guardar = () => {
    tentar();
    if (Object.keys(falta).length || deQual === null || papel.abrindo) return;
    void envio.mandar(
      async () => {
        const r = await apiContratos.guardar(corpoDeGuardar({ id, tipo, ramo, lojaId: deQual || null }, f, campos));
        if (!papel.paginas) return { ...r, semPapel: '' };
        try {
          const arquivo = await papel.arquivo();
          if (arquivo) await apiContratos.papel(r.id, arquivo, deQual ? undefined : lojaDoPapel || opcoes?.lojas[0]?.id);
          return { ...r, semPapel: '' };
        } catch (e) {
          // O contrato já está guardado: a pessoa junta o papel na gaveta dele.
          return { ...r, semPapel: handleApiError(e, 'O papel não chegou.') };
        }
      },
      (r) => {
        if (r.semPapel) toast.error(`O contrato está guardado, mas o papel não entrou: ${r.semPapel} Junte de novo em "Guardar o papel".`, 12_000);
        else toast.success('Guardado. Lembro você antes de a data chegar.', 7000);
        aoMudar();
        aoAbrir(r.id);
      },
    );
  };

  const nome = tipo === 'servico' ? RAMOS_DO_SERVICO.find((r) => r.v === ramo)?.rotulo : TIPOS_DE_CONTRATO.find((t) => t.v === tipo)?.rotulo;
  return (
    <Gaveta
      titulo={`Guardar um contrato: ${nome?.toLowerCase() ?? ''}`}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={envio.enviando} onClick={aoVoltar}>
            Voltar
          </Button>
          <Button type="button" className={BOTAO_DO_PE} disabled={!opcoes || envio.enviando || papel.abrindo} onClick={guardar}>
            {envio.enviando ? 'Guardando…' : 'Guardar'}
          </Button>
        </>
      }
    >
      <div ref={caixa} className="space-y-4 text-sm" data-guardar={tipo}>
        <p className={texto2}>Só o nome é obrigatório. O que você não souber agora, põe depois.</p>
        {erroDasOpcoes && (
          <Faixa tom="critico" aoVivo>
            <p>{erroDasOpcoes}</p>
            <Button type="button" size="sm" variant="outline" className="mt-2" onClick={lerDeNovo}>
              Tentar de novo
            </Button>
          </Faixa>
        )}
        {opcoes && opcoes.lojas.length > 1 && (
          <Campo id={`${base}-loja`} rotulo="De qual loja" erro={tentou ? faltaLoja : undefined}>
            <Select id={`${base}-loja`} value={loja === null ? '' : loja || 'todas'} onChange={(e) => setLoja(e.target.value === '' ? null : e.target.value === 'todas' ? '' : e.target.value)} {...ligado(`${base}-loja`, { erro: tentou ? faltaLoja : undefined })}>
              <option value="">Escolha</option>
              {opcoes.lojas.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.nome}
                </option>
              ))}
              <option value="todas">Vale para todas as lojas</option>
            </Select>
          </Campo>
        )}
        <OsCampos id={base} campos={campos} f={f} erros={erros} fornecedores={opcoes?.fornecedores ?? []} aoMudar={(parte) => setF((a) => ({ ...a, ...parte }))} />
        <CampoDoPapel id={`${base}-papel`} papel={papel} variasFotos={variasFotos} ocupado={envio.enviando} />
        {papel.paginas && deQual === '' && opcoes && <EmQueLoja id={`${base}-loja-do-papel`} lojas={opcoes.lojas} valor={lojaDoPapel || opcoes.lojas[0].id} aoMudar={setLojaDoPapel} />}
        {pe && (
          <Faixa tom="critico" aoVivo>
            {pe}
          </Faixa>
        )}
      </div>
    </Gaveta>
  );
}

export function MudarOsDados({ d, aoFechar, aoMudar }: DoContrato) {
  const base = useId();
  // Os campos são os do contrato como a pessoa o viu ao abrir: vai só o que ela mudou.
  const antes = useRef(d.preencher ? formDe(d.preencher) : FORM_VAZIO).current;
  const campos = useRef(camposDo(d.tipo, d.preencher?.ramo ?? null).filter((c) => c.campo !== 'acabaEm')).current;
  const { opcoes, erro: erroDasOpcoes, tentar: lerDeNovo } = useOpcoes();
  const [f, setF] = useState(antes);
  const envio = useEnvio({ aoFechar, aoMudar });
  const { caixa, tentou, tentar } = useTentativa<HTMLDivElement>();
  const falta = faltaNoForm(f, campos);
  const erros = tentou ? falta : {};
  const corpo = corpoDeMudar(d.versao, antes, f, campos);
  const mudou = Object.keys(corpo).length > 1;
  const guardar = () => {
    tentar();
    if (Object.keys(falta).length || !mudou) return;
    void envio.mandar(
      () => apiContratos.mudar(d.id, corpo),
      () => {
        toast.success('Guardado. Os avisos foram refeitos.', 7000);
        aoMudar();
        aoFechar();
      },
    );
  };
  return (
    <Quadro titulo="Mudar os dados" botao="Guardar" pronto={mudou} envio={{ ...envio, erro: recadoDoPe(erros, envio.erro) }} voltarPara={NO_ALTO} aoFechar={aoFechar} aoEnviar={guardar}>
      <div ref={caixa} className="space-y-4">
        {erroDasOpcoes && (
          <Faixa tom="critico" aoVivo>
            <p>{erroDasOpcoes}</p>
            <Button type="button" size="sm" variant="outline" className="mt-2" onClick={lerDeNovo}>
              Tentar de novo
            </Button>
          </Faixa>
        )}
        <OsCampos id={base} campos={campos} f={f} erros={erros} fornecedores={opcoes?.fornecedores ?? null} aoMudar={(parte) => setF((a) => ({ ...a, ...parte }))} />
        <p className={texto2}>A data do fim se muda em &quot;Corrigir uma data&quot;, com o papel na mão.</p>
      </div>
    </Quadro>
  );
}

export function GuardarOPapel({ d, aoFechar, aoMudar }: DoContrato) {
  const base = useId();
  const papel = useOPapel();
  const envio = useEnvio({ aoFechar, aoMudar });
  const { opcoes, erro: erroDasOpcoes, tentar } = useOpcoes();
  const [loja, setLoja] = useState('');
  const pedeLoja = !d.lojaId && (opcoes?.lojas.length ?? 0) > 1;
  const daLoja = d.lojaId ? undefined : loja || opcoes?.lojas[0]?.id;
  const guardar = () =>
    void envio.mandar(
      async () => apiContratos.papel(d.id, (await papel.arquivo())!, daLoja),
      () => {
        toast.success('Papel guardado. Ele aparece também em Papéis e prazos.', 7000);
        aoMudar();
        aoFechar();
      },
    );
  return (
    <Quadro titulo="Guardar o papel" botao="Guardar" pronto={!!papel.paginas && !papel.abrindo && (!!d.lojaId || !!daLoja)} envio={envio} voltarPara={NO_ALTO} aoFechar={aoFechar} aoEnviar={guardar}>
      <p className="break-words">
        O papel de <b>{d.nome}</b>.
      </p>
      {pedeLoja && opcoes && <EmQueLoja id={`${base}-loja`} lojas={opcoes.lojas} valor={daLoja ?? ''} aoMudar={setLoja} />}
      {!d.lojaId && erroDasOpcoes && (
        <Faixa tom="critico" aoVivo>
          <p>{erroDasOpcoes}</p>
          <Button type="button" size="sm" variant="outline" className="mt-2" onClick={tentar}>
            Tentar de novo
          </Button>
        </Faixa>
      )}
      <CampoDoPapel id={`${base}-papel`} papel={papel} variasFotos={false} ocupado={envio.enviando} />
      <p className={texto2}>Guardar o papel não muda as datas que você já conferiu.</p>
    </Quadro>
  );
}

// ── os campos ────────────────────────────────────────────────────────────────

function OsCampos({ id, campos, f, erros, fornecedores, aoMudar }: {
  id: string;
  campos: readonly CampoNaTela[];
  f: FormDoContrato;
  erros: Partial<Record<CampoDoForm, string>>;
  /** Nulo: ainda lendo. O que já está escolhido não se perde por isso. */
  fornecedores: OpcoesDosContratos['fornecedores'] | null;
  aoMudar: (parte: Partial<FormDoContrato>) => void;
}) {
  return (
    <>
      {campos.map((c) => (
        <UmCampo key={c.campo} id={`${id}-${c.campo}`} c={c} f={f} erro={erros[c.campo]} fornecedores={fornecedores} aoMudar={aoMudar} />
      ))}
    </>
  );
}

const MAXIMO: Partial<Record<CampoDoForm, number>> = { nome: LETRAS.nome, comQuem: LETRAS.comQuem, indice: LETRAS.indice, sobre: LETRAS.sobre, onde: LETRAS.onde, seSairAntes: LETRAS.seSairAntes };
function UmCampo({ id, c, f, erro, fornecedores, aoMudar }: {
  id: string;
  c: CampoNaTela;
  f: FormDoContrato;
  erro?: string;
  fornecedores: OpcoesDosContratos['fornecedores'] | null;
  aoMudar: (parte: Partial<FormDoContrato>) => void;
}) {
  const liga = ligado(id, { dica: c.dica, erro });
  switch (c.campo) {
    case 'valor':
    case 'incendio':
    case 'equipamentos': {
      const campo = c.campo;
      return <CampoDeDinheiro id={id} rotulo={c.rotulo} dica={c.dica} valor={f[campo]} aoMudar={(v) => aoMudar({ [campo]: v })} erro={erro} />;
    }
    case 'comecaEm':
    case 'acabaEm': {
      const campo = c.campo;
      return <CampoDoDia id={id} rotulo={c.rotulo} dica={c.dica} valor={f[campo]} aoMudar={(v) => aoMudar({ [campo]: v })} de={O_MENOR_DIA} ate={O_MAIOR_DIA} erro={erro} />;
    }
    case 'menosComissao':
      return <CampoDePorcento id={id} rotulo={c.rotulo} dica={c.dica} sufixo="pontos" valor={f.menosComissao} aoMudar={(menosComissao) => aoMudar({ menosComissao })} erro={erro} />;
    case 'diaDoMes':
    case 'meses': {
      const campo = c.campo;
      return (
        <Campo id={id} rotulo={c.rotulo} dica={c.dica} erro={erro}>
          <Input id={id} className="max-w-28" inputMode="numeric" autoComplete="off" maxLength={3} value={f[campo]} onChange={(e) => aoMudar({ [campo]: e.target.value.replace(/\D/g, '') })} {...liga} />
        </Campo>
      );
    }
    case 'fornecedorId': {
      const sabe = fornecedores?.some((x) => x.id === f.fornecedorId);
      return (
        <Campo id={id} rotulo={c.rotulo} dica={c.dica} erro={erro}>
          <Select id={id} value={f.fornecedorId} onChange={(e) => aoMudar({ fornecedorId: e.target.value })} {...liga}>
            <option value="">Não está no cadastro</option>
            {f.fornecedorId && !sabe && <option value={f.fornecedorId}>{fornecedores ? 'A que já está escolhida' : 'Lendo o cadastro…'}</option>}
            {fornecedores?.map((x) => (
              <option key={x.id} value={x.id}>
                {x.nome}
              </option>
            ))}
          </Select>
        </Campo>
      );
    }
    case 'mesDoReajuste':
      return (
        <Campo id={id} rotulo={c.rotulo} dica={c.dica} erro={erro}>
          <Select id={id} value={f.mesDoReajuste} onChange={(e) => aoMudar({ mesDoReajuste: e.target.value })} {...liga}>
            <option value="">Não sei</option>
            {MESES.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </Select>
        </Campo>
      );
    case 'naMatricula':
      return (
        <Campo id={id} rotulo={c.rotulo} dica={c.dica} erro={erro}>
          <Select id={id} value={f.naMatricula} onChange={(e) => aoMudar({ naMatricula: e.target.value as FormDoContrato['naMatricula'] })} {...liga}>
            <option value="">Não sei</option>
            <option value="sim">Está</option>
            <option value="nao">Não está</option>
          </Select>
        </Campo>
      );
    case 'garantias':
      return (
        <fieldset className="min-w-0 space-y-2">
          <legend className="mb-1 text-sm font-semibold">{c.rotulo}</legend>
          <p className={`text-xs ${texto2}`}>Marque todas as que o contrato pede. Com mais de uma, eu aviso: a lei só deixa uma.</p>
          {GARANTIAS.map((g) => (
            <Marca
              key={g.v}
              id={`${id}-${g.v}`}
              marcada={f.garantias.includes(g.v)}
              aoMudar={(sim) => aoMudar({ semGarantia: false, garantias: GARANTIAS.map((x) => x.v).filter((v) => (v === g.v ? sim : f.garantias.includes(v))) })}
            >
              {g.rotulo}
            </Marca>
          ))}
          <Marca id={`${id}-sem`} marcada={f.semGarantia} aoMudar={(sim) => aoMudar({ semGarantia: sim, garantias: [] })}>
            O contrato não pede garantia
          </Marca>
        </fieldset>
      );
    default: {
      const campo = c.campo;
      return (
        <Campo id={id} rotulo={c.rotulo} dica={c.dica} erro={erro}>
          <Input id={id} maxLength={MAXIMO[campo]} autoComplete="off" value={f[campo]} onChange={(e) => aoMudar({ [campo]: e.target.value })} {...liga} />
        </Campo>
      );
    }
  }
}

/** O contrato que vale para todas as lojas tem o papel guardado na pasta de uma delas. */
function EmQueLoja({ id, lojas, valor, aoMudar }: { id: string; lojas: OpcoesDosContratos['lojas']; valor: string; aoMudar: (v: string) => void }) {
  return (
    <Campo id={id} rotulo="Em que loja fica o papel">
      <Select id={id} value={valor} onChange={(e) => aoMudar(e.target.value)}>
        {lojas.map((l) => (
          <option key={l.id} value={l.id}>
            {l.nome}
          </option>
        ))}
      </Select>
    </Campo>
  );
}

/** A foto ou o PDF do contrato, com a prévia. Sem o leitor de documentos, é uma foto só ou o PDF. */
function CampoDoPapel({ id, papel, variasFotos, ocupado }: { id: string; papel: OPapelNaMao; variasFotos: boolean; ocupado: boolean }) {
  const campo = useRef<HTMLInputElement>(null);
  const trocando = useRef<number | null>(null);
  const escolheu = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const lista = Array.from(e.target.files ?? []);
    e.target.value = '';
    const pagina = trocando.current;
    trocando.current = null;
    if (!lista.length) return;
    // Uma foto só: a nova toma o lugar da que estava.
    if (!variasFotos || papel.pdf) papel.limpar();
    await papel.receber(variasFotos ? lista : lista.slice(0, 1), papel.fotos.length && variasFotos ? pagina : null);
  };
  return (
    <div className="space-y-2">
      <Campo
        id={id}
        rotulo="O papel (opcional)"
        dica={papel.abrindo ? 'Um instante, estou abrindo o arquivo.' : variasFotos ? 'Fotos das páginas, uma de cada vez, ou um PDF.' : 'Uma foto ou um PDF, até 10 MB. Com mais de uma página, mande o PDF.'}
      >
        <Input ref={campo} id={id} type="file" accept={ACEITA_O_ARQUIVO} multiple={variasFotos} disabled={ocupado || papel.abrindo} onChange={(e) => void escolheu(e)} {...ligado(id, { dica: true })} />
      </Campo>
      {papel.pdf && (
        <p className="flex flex-wrap items-center gap-2 break-words">
          <span className="min-w-0 break-all">{papel.pdf.name}</span>
          <Button type="button" size="sm" variant="ghost" disabled={ocupado} onClick={papel.limpar}>
            Tirar
          </Button>
        </p>
      )}
      {papel.fotos.length > 0 && (
        <AsPaginas
          fotos={papel.fotos}
          ocupado={ocupado || papel.abrindo}
          aoTrocar={(pagina) => {
            trocando.current = pagina;
            campo.current?.click();
          }}
          aoTirar={papel.tirar}
        />
      )}
    </div>
  );
}
