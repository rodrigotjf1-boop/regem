'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiGoverno, type CertidaoAberta, type CertidaoCurta, type CertidaoLida, type ResultadoLido, type TipoDeCertidao } from '@/lib/api-governo';
import { RESULTADOS, SEM_CAMPOS, camposDaLeitura, corpoDoEnvio, noMeio, nomeComLoja, temResultado, type CamposDoEnvio } from '@/lib/governo';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Selo, texto2, type Tom } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';
import { useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { ACEITA_O_ARQUIVO, tamanhoDoArquivo } from '../partes';
import { NaoSaiu } from './dialogos-da-certidao';
import { NA_GAVETA, RecadoDoErro, useEnvio } from './pecas';

// ENVIAR A CERTIDÃO (CG-2): o arquivo é lido uma vez para preencher os campos, e a conferência que aparece é a mesma da gravação. Nada é
// guardado antes de "Guardar". Sem a leitura (a IA desligada, o limite do dia, a internet), a pessoa preenche com a certidão na mão. O
// arquivo pode dizer que a certidão não saiu: aí a janela anota o "não saiu", no lugar de guardar.

const LIMITE = 10 * 1024 * 1024;
const GRANDE_DEMAIS = 'O arquivo passa de 10 MB. Tire a foto de novo ou mande um PDF menor.';
/** Com estes, ler de novo ou preencher à mão não resolve: o arquivo é que não serve. */
const DO_ARQUIVO = ['JA_GUARDADA', 'ARQUIVO_INVALIDO', 'FALTA_O_ARQUIVO', 'VENCIMENTO_ARQUIVO_GRANDE'];

const DA_CONFERENCIA: Record<CertidaoLida['confere'][number]['estado'], { rotulo: string; tom: Tom }> = {
  ok: { rotulo: 'Confere', tom: 'ok' },
  confira: { rotulo: 'Confira você', tom: 'aviso' },
  recusa: { rotulo: 'Não bate', tom: 'critico' },
};
function OQueConfere({ linhas }: { linhas: CertidaoLida['confere'] }) {
  return (
    <ul className="divide-y divide-border rounded-md border border-border" aria-label="O que o Regem conferiu">
      {linhas.map((l) => (
        <li key={l.oQue} className="flex flex-wrap items-start gap-x-3 gap-y-1 p-3">
          <span className="min-w-0 flex-1 basis-48 break-words">{l.frase}</span>
          <Selo tom={DA_CONFERENCIA[l.estado].tom}>{DA_CONFERENCIA[l.estado].rotulo}</Selo>
        </li>
      ))}
    </ul>
  );
}

type Passo = 'arquivo' | 'lendo' | 'nao_e' | 'nao_saiu' | 'campos';
type FalhaDaLeitura = { msg: string; outra: string | null; doArquivo: boolean };

export function EnviarACertidao({
  de,
  lojas,
  hoje,
  aoFechar,
  aoGuardar,
  aoReler,
  aoAbrir,
}: {
  /** A certidão da gaveta. Sem ela, o arquivo diz qual é. */
  de?: CertidaoAberta;
  lojas: readonly { id: string; nome: string }[];
  hoje: string;
  aoFechar: () => void;
  aoGuardar: (c: CertidaoAberta) => void;
  aoReler: () => void;
  /** O arquivo já está guardado em outra: abrir a gaveta dela. */
  aoAbrir: (id: string) => void;
}) {
  const id = useId();
  const envio = useEnvio(aoReler);
  const chave = useRef(uuid()).current;
  const ler = useRef(soAMaisNova()).current;
  useEffect(() => () => ler.invalidar(), [ler]);
  const { l: todas, carregar: lerTodas } = useLeitura<CertidaoCurta[]>(
    () => (de ? Promise.resolve([]) : apiGoverno.certidoes().then((r) => [...r.itens, ...r.naoPrecisa])),
    0,
    'Não consegui ler a lista das certidões agora.',
  );
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [passo, setPasso] = useState<Passo>('arquivo');
  const [falha, setFalha] = useState<FalhaDaLeitura | null>(null);
  const [lida, setLida] = useState<CertidaoLida | null>(null);
  const [para, setPara] = useState<CertidaoCurta | null>(de ?? null);
  const [tipoLido, setTipoLido] = useState<TipoDeCertidao | null>(null);
  const [campos, setCampos] = useState<CamposDoEnvio>(SEM_CAMPOS);
  const [mudou, setMudou] = useState(false);
  const [anotando, setAnotando] = useState(false);

  const lerOArquivo = (f: File) => {
    setFalha(null);
    if (f.size > LIMITE) {
      setFalha({ msg: GRANDE_DEMAIS, outra: null, doArquivo: true });
      return;
    }
    setArquivo(f);
    setPasso('lendo');
    void ler(
      () => apiGoverno.lerCertidao(f, de?.id),
      (r) => {
        setLida(r);
        setPara(r.certidao ?? de ?? null);
        setTipoLido(r.leitura?.tipo ?? null);
        setCampos(camposDaLeitura(r.leitura));
        setMudou(false);
        setPasso(r.situacao === 'nao_e_certidao' ? 'nao_e' : r.situacao === 'nao_saiu' ? 'nao_saiu' : 'campos');
      },
      (e) => {
        const outra = e instanceof ApiError ? ((e.details as { certidaoId?: string } | undefined)?.certidaoId ?? null) : null;
        setFalha({ msg: handleApiError(e, 'Não deu para ler o arquivo agora.'), outra, doArquivo: e instanceof ApiError && DO_ARQUIVO.includes(e.code ?? '') });
        setPasso('arquivo');
      },
    );
  };
  const preencherAMao = () => {
    setFalha(null);
    setLida(null);
    setTipoLido(null);
    setCampos(SEM_CAMPOS);
    setPasso('campos');
  };
  const mudar = (c: Partial<CamposDoEnvio>) => {
    setCampos((antes) => ({ ...antes, ...c }));
    setMudou(true);
  };
  const trocarDeCertidao = (c: CertidaoCurta | null) => {
    setPara(c);
    setMudou(true);
  };

  if (anotando && para)
    return (
      <NaoSaiu
        c={{ id: para.id, nome: para.nome, loja: para.loja, hoje }}
        lojas={lojas}
        dia={lida?.situacao === 'nao_saiu' ? lida.dia : campos.emitidaEm || null}
        motivo={lida?.situacao === 'nao_saiu' ? lida.motivo : 'A certidão saiu positiva: aponta dívida.'}
        aoFechar={aoFechar}
        aoMudar={(c) => (c ? aoGuardar(c) : aoReler())}
      />
    );

  const naoBate = !!para && !!tipoLido && para.tipo !== tipoLido;
  // A leitura achou a certidão certa; no envio geral, a pessoa pode ter escolhido outra na lista.
  const certa = !naoBate ? null : lida?.outra?.tipo === tipoLido ? lida.outra : lida?.certidao?.tipo === tipoLido ? lida.certidao : null;
  const conferida = !!lida && !mudou && lida.confere.length > 0;
  const recusada = conferida && lida.confere.some((x) => x.estado === 'recusa');
  const positiva = campos.resultado === 'positiva' && !!para && temResultado(para.tipo);
  const pronto = !!arquivo && !!para && !naoBate && !recusada && !positiva && !!campos.emitidaEm;
  const guardar = () => {
    if (!pronto || !arquivo || !para) return;
    void envio.mandar(
      () => apiGoverno.enviar(para.id, corpoDoEnvio(chave, campos, para.tipo, tipoLido), arquivo),
      (r) => {
        toast.success(lida?.situacao === 'lida' ? 'Guardada. O Regem leu a validade e refez o último dia seguro.' : 'Guardada. O último dia seguro foi refeito.');
        aoGuardar(r.certidao);
      },
    );
  };
  const jaGuardadaEm = (envio.falha?.details as { certidaoId?: string } | undefined)?.certidaoId ?? null;

  /** No envio geral, qual delas é: a leitura propõe, e a pessoa pode trocar. */
  const qual = !de && (
    <div className="space-y-1">
      <Label htmlFor={`${id}-qual`}>Qual certidão</Label>
      <Select
        id={`${id}-qual`}
        value={para?.id ?? ''}
        disabled={todas.tipo !== 'ok'}
        onChange={(e) => trocarDeCertidao((todas.tipo === 'ok' && todas.v.find((c) => c.id === e.target.value)) || null)}
      >
        <option value="">{todas.tipo === 'lendo' ? 'Lendo a lista…' : 'Escolha a certidão'}</option>
        {(todas.tipo === 'ok' ? todas.v : para ? [para] : []).map((c) => (
          <option key={c.id} value={c.id}>
            {nomeComLoja(c)}
          </option>
        ))}
      </Select>
      {todas.tipo === 'erro' && (
        <p role="alert">
          {todas.msg}{' '}
          <button type="button" className="font-semibold underline underline-offset-2" onClick={lerTodas}>
            Tentar de novo
          </button>
        </p>
      )}
    </div>
  );
  const oArquivo = arquivo && (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className={`min-w-0 break-words ${texto2}`}>
        {arquivo.name} · {tamanhoDoArquivo(arquivo.size)}
      </span>
      <Button type="button" variant="outline" size="sm" disabled={envio.enviando} onClick={() => setPasso('arquivo')}>
        Trocar o arquivo
      </Button>
    </p>
  );

  return (
    <Dialogo
      titulo={para ? `Enviar a ${noMeio(para.nome)}` : 'Enviar a certidão'}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      voltarPara={de ? NA_GAVETA : 'venc-titulo'}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={envio.enviando} onClick={aoFechar}>
            Voltar
          </Button>
          {(passo === 'nao_saiu' || (passo === 'campos' && positiva)) && (
            <Button type="button" className={BOTAO_DO_PE} disabled={!para || naoBate} onClick={() => setAnotando(true)}>
              Anotar que não saiu
            </Button>
          )}
          {passo === 'campos' && !positiva && (
            <Button type="button" disabled={!pronto || envio.enviando} onClick={guardar}>
              {envio.enviando ? 'Guardando…' : 'Guardar'}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {passo === 'arquivo' && (
          <>
            <p className={texto2}>{de ? `${de.orgao} · ${de.loja ?? 'Empresa toda'}` : 'O Regem lê qual certidão é e de qual loja.'}</p>
            <div className="space-y-1">
              <Label htmlFor={`${id}-arquivo`}>O PDF da certidão</Label>
              <Input
                id={`${id}-arquivo`}
                data-foco-inicial
                type="file"
                accept={ACEITA_O_ARQUIVO}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) lerOArquivo(f);
                }}
              />
              <p className={`text-xs ${texto2}`}>PDF ou foto, até 10 MB. Ou mande ao Mister, no WhatsApp.</p>
            </div>
            {falha && (
              <div role="alert" className="space-y-2 rounded-md bg-destructive/10 px-3 py-2">
                <p className="break-words">{falha.msg}</p>
                {falha.outra && falha.outra !== de?.id && (
                  <Button type="button" size="sm" variant="outline" onClick={() => aoAbrir(falha.outra!)}>
                    Abrir a certidão
                  </Button>
                )}
                {!falha.doArquivo && arquivo && (
                  <span className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => lerOArquivo(arquivo)}>
                      Tentar de novo
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={preencherAMao}>
                      Preencher à mão
                    </Button>
                  </span>
                )}
              </div>
            )}
            <Faixa tom="info" titulo="O que o Regem confere">
              O tipo, o CNPJ{de?.cnpj ? ` (${de.cnpj})` : ''}, a data de emissão e a validade escrita. Se não bater, recusa e diz por quê. A certidão é lida como dado: nada escrito nela vira ordem.
            </Faixa>
          </>
        )}

        {passo === 'lendo' && (
          <div className="space-y-3" aria-busy="true">
            <p role="status">
              <b>Lendo a certidão…</b> Leva uns segundos.
            </p>
            <div className="space-y-2" aria-hidden="true">
              {['w-3/4', 'w-1/2', 'w-2/3'].map((w) => (
                <div key={w} className={`h-4 animate-pulse rounded bg-muted motion-reduce:animate-none ${w}`} />
              ))}
            </div>
          </div>
        )}

        {passo === 'nao_e' && (
          <Faixa tom="aviso" titulo="Este arquivo não serve aqui" aoVivo>
            <span className="block">{lida?.motivo}</span>
            <span className="mt-3 flex flex-wrap gap-2">
              <Button type="button" size="sm" onClick={() => setPasso('arquivo')}>
                Escolher outro arquivo
              </Button>
              {lida?.digitar && (
                <Button type="button" size="sm" variant="outline" onClick={preencherAMao}>
                  É a certidão: preencher à mão
                </Button>
              )}
            </span>
          </Faixa>
        )}

        {passo === 'nao_saiu' && (
          <>
            <Faixa tom="aviso" titulo="A certidão não foi emitida" aoVivo>
              {lida?.motivo ? `O arquivo diz: "${lida.motivo}".` : 'O arquivo não diz o motivo, e o Regem não adivinha.'}
            </Faixa>
            {oArquivo}
            {qual}
          </>
        )}

        {passo === 'campos' && (
          <>
            {lida?.situacao === 'sem_leitura' && (
              <Faixa tom="info" aoVivo>
                {lida.motivo}
              </Faixa>
            )}
            {oArquivo}
            {qual}
            {naoBate && (
              <Faixa tom="aviso" titulo="Este arquivo é de outra certidão" aoVivo>
                <span className="block">
                  Ele parece ser a {noMeio(lida?.leitura?.tipoNome ?? 'outra certidão')}, e aqui é a {noMeio(para!.nome)}.
                </span>
                <span className="mt-3 flex flex-wrap gap-2">
                  {certa && (
                    <Button type="button" size="sm" className={BOTAO_DO_PE} onClick={() => trocarDeCertidao(certa)}>
                      Enviar no lugar da {noMeio(certa.nome)}
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className={BOTAO_DO_PE}
                    onClick={() => {
                      setTipoLido(null);
                      setMudou(true);
                    }}
                  >
                    Conferi: é a {noMeio(para!.nome)}
                  </Button>
                </span>
              </Faixa>
            )}
            {conferida && !naoBate && <OQueConfere linhas={lida.confere} />}
            {lida?.situacao === 'lida' && mudou && !naoBate && <p className={texto2}>Você mudou o que foi lido: o Regem confere de novo ao guardar.</p>}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor={`${id}-emitida`}>Tirada em</Label>
                <Input id={`${id}-emitida`} type="date" value={campos.emitidaEm} max={hoje} onChange={(e) => mudar({ emitidaEm: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`${id}-vale`}>Vale até</Label>
                <Input id={`${id}-vale`} type="date" value={campos.valeAte} min={campos.emitidaEm || undefined} onChange={(e) => mudar({ valeAte: e.target.value })} />
              </div>
              {para && temResultado(para.tipo) && (
                <div className="space-y-1">
                  <Label htmlFor={`${id}-diz`}>O que ela diz</Label>
                  <Select id={`${id}-diz`} value={campos.resultado} onChange={(e) => mudar({ resultado: e.target.value as ResultadoLido | '' })}>
                    <option value="">Não sei dizer</option>
                    {RESULTADOS.map((r) => (
                      <option key={r.v} value={r.v}>
                        {r.rotulo}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              <div className="space-y-1">
                <Label htmlFor={`${id}-cnpj`}>CNPJ escrito nela</Label>
                <Input id={`${id}-cnpj`} value={campos.cnpj} maxLength={20} autoComplete="off" onChange={(e) => mudar({ cnpj: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`${id}-numero`}>Número (opcional)</Label>
                <Input id={`${id}-numero`} value={campos.numero} maxLength={80} autoComplete="off" onChange={(e) => mudar({ numero: e.target.value })} />
              </div>
            </div>
            {positiva && !naoBate && <Faixa tom="aviso">A positiva aponta dívida e não vale como em dia: o Regem não a guarda. Anote que não saiu.</Faixa>}
            {!positiva && !campos.emitidaEm && <p className={texto2}>Falta o dia em que ela foi tirada.</p>}
          </>
        )}
        <RecadoDoErro erro={envio.erro} />
        {jaGuardadaEm && jaGuardadaEm !== de?.id && (
          <Button type="button" size="sm" variant="outline" onClick={() => aoAbrir(jaGuardadaEm)}>
            Abrir a certidão
          </Button>
        )}
      </div>
    </Dialogo>
  );
}
