'use client';

import { useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import { apiFiscal } from '@/lib/api-fiscalizacao';
import { faltaNaChegada, primeiroDia, type LojaNaTela, type Orgao } from '@/lib/fiscalizacao';
import { FOTO_NAO_ABRIU } from '@/lib/foto-para-mandar';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Gaveta } from '@/components/ui/sobreposto';
import { Campo, CampoDoDia, ligado } from '@/components/dados-da-loja/pecas';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { RecadoDoErro } from '../governo/pecas';
import { AsPaginas } from '../leitor/etapas-do-leitor';
import { paginasParaMandar } from '../leitor/fotos';
import { useOPapel, type OPapelNaMao } from '../leitor/usar-o-papel';
import { ACEITA_O_ARQUIVO, mensagemDoErro } from '../partes';
import { CampoDoOrgao } from './dados-do-papel';
import { NaoMandou, recadoDoPe, useEnvio, useTentativa, type DaJanela } from './pecas';

// O PAPEL NA MÃO (protótipo `mockups/regem-quando-o-fiscal-chega.html`, "O papel que ele deixou" e "Guardar um papel"): as fotos das páginas ou um PDF, e quando ele chegou. O
// papel vai direto para o presidente: quem manda da loja não vê o prazo nem o valor, e a foto não fica com ele (QF-11). O prazo só entra na conta depois de conferido.

const FORMULARIO = 'fiscal-papel';

async function paginasDe(papel: OPapelNaMao): Promise<File[]> {
  if (papel.pdf) return [papel.pdf];
  try {
    return await paginasParaMandar(papel.fotos);
  } catch (e) {
    throw new NaoMandou(mensagemDoErro(e, FOTO_NAO_ABRIU));
  }
}

/** As fotos, uma por página, ou um PDF. */
function AsFotosDoPapel({ papel, ocupado, erro }: { papel: OPapelNaMao; ocupado: boolean; erro: string }) {
  const camera = useRef<HTMLInputElement>(null);
  const doArquivo = useRef<HTMLInputElement>(null);
  const trocar = useRef<number | null>(null);
  const parado = ocupado || papel.abrindo;
  const receber = (e: React.ChangeEvent<HTMLInputElement>) => {
    const lista = Array.from(e.target.files ?? []);
    // O mesmo arquivo pode ser escolhido de novo.
    e.target.value = '';
    const pagina = trocar.current;
    trocar.current = null;
    if (lista.length) void papel.receber(lista, pagina);
  };
  const tirarFoto = (pagina: number | null) => {
    trocar.current = pagina;
    camera.current?.click();
  };
  const tem = papel.paginas !== null;
  return (
    <fieldset className="min-w-0 space-y-3">
      <legend className="mb-1 text-sm font-semibold">Foto de cada página</legend>
      {papel.fotos.length > 0 && <AsPaginas fotos={papel.fotos} ocupado={parado} aoTrocar={tirarFoto} aoTirar={papel.tirar} />}
      {papel.pdf && (
        <p className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 break-all">{papel.pdf.name}</span>
          <Button type="button" size="sm" variant="ghost" disabled={parado} onClick={papel.limpar}>
            Tirar o PDF
          </Button>
        </p>
      )}
      {!papel.pdf && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant={tem ? 'outline' : 'default'} className={BOTAO_DO_PE} disabled={parado} aria-describedby={erro ? 'fiscal-paginas-erro' : undefined} data-falta={erro ? '' : undefined} onClick={() => tirarFoto(null)}>
            {tem ? 'Mais uma página' : 'Tirar foto'}
          </Button>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={parado} onClick={() => doArquivo.current?.click()}>
            Escolher arquivo
          </Button>
        </div>
      )}
      {papel.abrindo && (
        <p role="status" className={`text-xs ${texto2}`}>
          Um instante, estou abrindo a foto.
        </p>
      )}
      {erro && (
        <p id="fiscal-paginas-erro" className="text-xs font-semibold text-destructive">
          {erro}
        </p>
      )}
      <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" tabIndex={-1} aria-label="Foto de uma página do papel" onChange={receber} />
      <input ref={doArquivo} type="file" accept={ACEITA_O_ARQUIVO} multiple className="hidden" tabIndex={-1} aria-label="Arquivo do papel" onChange={receber} />
    </fieldset>
  );
}

export function GuardarOPapel({ presidente, lojas, visita, voltarPara, aoAbrir, aoFechar, aoMudar }: DaJanela & {
  presidente: boolean;
  lojas: readonly LojaNaTela[];
  /** O papel que o fiscal deixou numa visita: a loja é a dela. Na de hoje, ele chegou até a hora em que o fiscal saiu; na que ficou aberta de outro dia, a pessoa diz. */
  visita?: { id: string; lojaId: string; deHoje: boolean; saiu: string | null };
  voltarPara: string;
  /** Abre o papel guardado. Só o presidente abre. */
  aoAbrir: (id: string) => void;
}) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const papel = useOPapel();
  const { caixa, tentou, tentar } = useTentativa<HTMLFormElement>();
  const deHoje = visita?.deHoje ? lojas.find((l) => l.id === visita.lojaId) : undefined;
  const [f, setF] = useState(() => ({
    lojaId: visita?.lojaId ?? (lojas.length === 1 ? lojas[0].id : ''),
    // O dia que decide o prazo não nasce preenchido: o papel que já estava na gaveta não chegou hoje.
    recebidoDia: deHoje?.hoje ?? '',
    recebidoHora: (deHoje && (visita?.saiu ?? deHoje.agora)) || '',
    orgao: '' as Orgao | '',
    orgaoNome: '',
  }));
  const mudar = (campos: Partial<typeof f>) => setF((a) => ({ ...a, ...campos }));
  const loja = lojas.find((l) => l.id === f.lojaId) ?? lojas[0];
  const hoje = loja?.hoje ?? '';

  const falta: Partial<Record<'papel' | 'loja' | 'orgaoNome' | 'recebidoDia', string>> = {
    ...(papel.paginas ? {} : { papel: 'Tire a foto do papel, ou escolha o arquivo.' }),
    ...(f.lojaId ? {} : { loja: 'Escolha a loja.' }),
    ...(f.orgao === 'outro' && !f.orgaoNome.trim() ? { orgaoNome: 'Escreva o nome do órgão.' } : {}),
    ...faltaNaChegada(f, hoje, true),
  };
  const erro = tentou ? falta : {};

  const mandar = () => {
    tentar();
    if (papel.abrindo || Object.keys(falta).length) return;
    void envio.mandar(
      async () => {
        const chegada = { recebidoDia: f.recebidoDia, recebidoHora: f.recebidoHora || undefined };
        const paginas = await paginasDe(papel);
        if (visita)
          try {
            return await apiFiscal.mandar({ ...chegada, visitaId: visita.id }, paginas);
          } catch (e) {
            // Outra pessoa já disse como a visita terminou: o papel vai do mesmo jeito, pela loja. Ele nunca se perde por causa dela.
            if (!(e instanceof ApiError && (e.code === 'VISITA_ACABOU' || e.code === 'VISITA_NAO_ENCONTRADA'))) throw e;
          }
        return apiFiscal.mandar({ ...chegada, lojaId: f.lojaId, ...(f.orgao ? { orgao: f.orgao, orgaoNome: f.orgao === 'outro' ? f.orgaoNome.trim() : undefined } : {}) }, paginas);
      },
      (r) => {
        aoMudar();
        aoFechar();
        if (!presidente) toast.success(r.jaEstava ? 'Este papel já estava com o presidente.' : 'Mandado ao presidente. Quem confere e responde é ele.', 8000);
        else if (r.jaEstava) toast.info('Este papel já estava aqui.');
        else toast.success('Guardado. Agora confira o prazo no papel.');
        if (presidente && r.id) aoAbrir(r.id);
      },
    );
  };

  return (
    <Gaveta
      titulo={visita ? 'O papel que ele deixou' : presidente ? 'Guardar um papel' : 'Mandar um papel ao presidente'}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={envio.enviando} onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="submit" form={FORMULARIO} className={BOTAO_DO_PE} disabled={envio.enviando || papel.abrindo}>
            {envio.enviando ? 'Um instante…' : presidente ? 'Guardar' : 'Mandar ao presidente'}
          </Button>
        </>
      }
    >
      <form
        id={FORMULARIO}
        ref={caixa}
        tabIndex={-1}
        data-foco-inicial
        className="space-y-4 text-sm outline-none"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          mandar();
        }}
      >
        <AsFotosDoPapel papel={papel} ocupado={envio.enviando} erro={erro.papel ?? ''} />
        {!visita && lojas.length > 1 && (
          <Campo id="fiscal-loja" rotulo="Loja" erro={erro.loja}>
            <Select id="fiscal-loja" value={f.lojaId} onChange={(e) => mudar({ lojaId: e.target.value })} {...ligado('fiscal-loja', { erro: erro.loja })}>
              <option value="">Escolha a loja</option>
              {lojas.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.nome}
                </option>
              ))}
            </Select>
          </Campo>
        )}
        <CampoDoDia
          id="fiscal-chegou"
          rotulo="A loja recebeu em"
          valor={f.recebidoDia}
          aoMudar={(recebidoDia) => mudar({ recebidoDia })}
          de={hoje ? primeiroDia(hoje) : ''}
          ate={hoje}
          dica={presidente ? 'O prazo conta desse dia.' : 'O dia certo ajuda quem vai responder.'}
          erro={erro.recebidoDia}
        />
        <Campo id="fiscal-chegou-hora" rotulo="A que horas" dica="Se souber.">
          <Input id="fiscal-chegou-hora" type="time" className="max-w-40" value={f.recebidoHora} onChange={(e) => mudar({ recebidoHora: e.target.value })} {...ligado('fiscal-chegou-hora', { dica: true })} />
        </Campo>
        {!visita && <CampoDoOrgao id="fiscal-de-quem" orgao={f.orgao} nome={f.orgaoNome} erro={erro.orgaoNome} aoMudar={mudar} semEscolha="Não sei" />}
        <p className={`text-xs ${texto2}`}>{presidente ? 'Depois da foto, você confere o prazo que está escrito.' : 'A foto vai direto ao presidente. Ela não fica com você, nem na lista da loja.'}</p>
        <RecadoDoErro erro={recadoDoPe(erro, envio.erro)} />
      </form>
    </Gaveta>
  );
}
