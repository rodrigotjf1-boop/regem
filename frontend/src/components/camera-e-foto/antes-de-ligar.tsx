'use client';

import { useId, useState } from 'react';
import { Bloco } from '@/components/conciliacao/quadro';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { AREA_DE_TEXTO } from '@/components/financeiro/contas/pecas';
import { LINK_DE_BOTAO } from '@/components/lucro/pecas';
import { Carregando } from '@/components/manutencao/pecas';
import { ACEITA_COMPROVANTE, CampoDoArquivo, QuadroDoEnvio, recusaDoComprovante } from '@/components/prazos-pessoas/quadro-do-envio';
import { doErro, useEnvio } from '@/components/prazos-pessoas/use-envio';
import { BotaoDaLinha, Dica, Linha, LINHAS } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { Selo } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';
import type { ApiError } from '@/lib/api';
import { apiCaixa } from '@/lib/api-caixa-conferido';
import {
  comoEstaACiencia, comoEstaOImpacto, LIMITES_DO_CAIXA, O_RELATORIO_DIZ, ondeSeLe, porLoja, quandoAbre, type AjustesDoCaixa, type LigarOCaixa,
} from '@/lib/caixa-conferido';
import { Campo, Escolhas } from './pecas';

// CAIXA E CÂMERA › ANTES DE LIGAR (OL-8): a equipe sabe, e o relatório de impacto está guardado. O botão "Ligar" só abre com as duas partes prontas, e
// o servidor confere de novo. Quem ainda não leu é contado, nunca nomeado.

type DosDialogos = { voltarPara: string; aoFechar: () => void; aoGravar: (feito: string) => void; aoErro: (e: ApiError) => boolean };
export type OQueLigar = 'ciencia' | 'impacto' | 'ligar';

export function AntesDeLigar({ l, aoAbrir }: { l: LigarOCaixa; aoAbrir: (o: OQueLigar) => void }) {
  const lojas = porLoja(l.ciencia);
  const dica = useId();
  return (
    <Bloco titulo="Antes de ligar">
      <ul className={LINHAS}>
        <Linha
          titulo="A ciência da equipe"
          detalhe={
            <>
              {comoEstaACiencia(l.ciencia)}
              {lojas && <span className="block">{lojas}</span>}
              {l.ciencia.titulo && !l.ciencia.pronta && <span className="block">{ondeSeLe(l.ciencia.titulo)}</span>}
            </>
          }
        >
          <Selo tom={l.ciencia.pronta ? 'ok' : 'aviso'}>{l.ciencia.pronta ? 'Pronto' : 'Falta'}</Selo>
          <BotaoDaLinha rotulo={l.ciencia.titulo ? 'Trocar o aviso' : 'Escrever o aviso'} de="A ciência da equipe" aoClicar={() => aoAbrir('ciencia')} />
        </Linha>
        <Linha titulo="O relatório de impacto" detalhe={comoEstaOImpacto(l.impacto)}>
          <Selo tom={l.impacto.pronto ? 'ok' : 'aviso'}>{l.impacto.pronto ? 'Pronto' : 'Falta'}</Selo>
          {l.impacto.url && (
            <a href={l.impacto.url} target="_blank" rel="noopener noreferrer" aria-label="Abrir o relatório de impacto" className={LINK_DE_BOTAO}>
              Abrir
            </a>
          )}
          <BotaoDaLinha rotulo={l.impacto.pronto ? 'Trocar' : 'Guardar o relatório'} de="O relatório de impacto" aoClicar={() => aoAbrir('impacto')} />
        </Linha>
      </ul>
      <Button type="button" disabled={l.faltam > 0} aria-describedby={dica} onClick={() => aoAbrir('ligar')}>
        Ligar
      </Button>
      <p id={dica} className="break-words text-sm text-secondary-foreground">
        {quandoAbre(l.faltam)}
      </p>
    </Bloco>
  );
}

export function Ligar({ l, voltarPara, aoFechar, aoGravar, aoErro }: DosDialogos & { l: LigarOCaixa }) {
  const envio = useEnvio();
  return (
    <QuadroDoEnvio
      titulo="Ligar a conferência do caixa"
      confirmar="Ligar"
      pronto
      voltarPara={voltarPara}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() => void envio.mandar({ versao: l.versao }, () => apiCaixa.mudarAjustes({ versao: l.versao, ligado: true }), () => aoGravar('Ligada. Confiro os turnos que fecharem daqui em diante.'), aoErro)}
    >
      <ul className="list-disc space-y-1 pl-5" tabIndex={-1} data-foco-inicial>
        <li className="break-words">Confiro os turnos que fecharem daqui em diante. O que já passou não entra.</li>
        <li className="break-words">O caixa com menos de 4 turnos no mesmo dia da semana ainda não entra: falta saber o que é comum nele.</li>
        <li className="break-words">Só você vê os casos. Nenhum diz quem estava no turno.</li>
      </ul>
    </QuadroDoEnvio>
  );
}

/** O aviso que a equipe lê: um texto pronto, que o presidente muda como quiser, ou um documento que a loja já publicou. */
export function OAvisoAEquipe(p: DosDialogos) {
  const { l, carregar } = useLeitura(apiCaixa.ajustes, 0, 'Não consegui ler o aviso agora.');
  if (l.tipo === 'ok') return <EscolherOAviso {...p} a={l.v} />;
  return (
    <Dialogo
      titulo="O aviso à equipe"
      aoFechar={p.aoFechar}
      voltarPara={p.voltarPara}
      rodape={
        <Button type="button" variant="outline" onClick={p.aoFechar}>
          Voltar
        </Button>
      }
    >
      {l.tipo === 'lendo' ? <Carregando texto="Lendo o aviso" /> : <Falhou msg={l.msg} tentar={carregar} />}
    </Dialogo>
  );
}

function EscolherOAviso({ a, voltarPara, aoFechar, aoGravar, aoErro }: DosDialogos & { a: AjustesDoCaixa }) {
  const envio = useEnvio();
  const outros = a.documentos.filter((d) => d.id !== a.documentoId);
  const [como, setComo] = useState<'texto' | 'documento'>('texto');
  const [documentoId, setDocumentoId] = useState('');
  const [texto, setTexto] = useState(a.aviso.texto);
  const [versao, setVersao] = useState(a.versao);
  const curto = texto.trim().length < LIMITES_DO_CAIXA.avisoNoMinimo;
  const ateLerem = a.ligado ? 'Todos leem de novo e, até lá, o recorte do balcão não sai.' : 'Leia antes de publicar.';
  const pronto = como === 'texto' ? !curto : !!documentoId;
  /** Outra pessoa mexeu nos ajustes: o que foi escrito aqui fica, com o recado, e o próximo toque já vai com a versão de agora. */
  const erro = (e: ApiError): boolean => {
    const agora = e.code === 'MUDOU' ? doErro<{ ajustes: LigarOCaixa }>(e).ajustes : undefined;
    if (!agora) return aoErro(e);
    setVersao(agora.versao);
    return false;
  };
  const enviar = () => {
    if (!pronto) return;
    if (como === 'documento') return void envio.mandar({ versao, documentoId }, () => apiCaixa.usarDocumento({ versao, documentoId }), () => aoGravar('Este é o aviso agora.'), erro);
    const corpo = { versao, texto: texto.trim() };
    void envio.mandar(corpo, (id) => apiCaixa.publicarAviso({ ...corpo, id }), () => aoGravar('Aviso publicado para a equipe de todas as lojas.'), erro);
  };
  return (
    <QuadroDoEnvio titulo="O aviso à equipe" confirmar={como === 'texto' ? 'Publicar' : 'Usar este'} pronto={pronto} largura="lg" voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      {outros.length > 0 && (
        <Escolhas
          rotulo="Qual aviso"
          foco
          opcoes={[
            { v: 'texto', rotulo: 'Publicar um texto novo', ajuda: 'Já vem escrito. Mude o que quiser.' },
            { v: 'documento', rotulo: 'Usar um documento que a equipe já tem', ajuda: 'Quem já deu ciência dele conta na hora.' },
          ]}
          valor={como}
          aoMudar={setComo}
        />
      )}
      {como === 'texto' ? (
        <Campo id="caixa-aviso" rotulo={a.aviso.titulo} ajuda={curto ? 'O texto está curto. Diga o que muda, o que é olhado e por quanto tempo fica.' : `Vale para todas as lojas. ${ateLerem}`}>
          <textarea
            id="caixa-aviso"
            rows={12}
            maxLength={LIMITES_DO_CAIXA.avisoNoMaximo}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            aria-describedby="caixa-aviso-ajuda"
            className={AREA_DE_TEXTO}
            data-foco-inicial={!outros.length || undefined}
          />
        </Campo>
      ) : (
        <Campo id="caixa-documento" rotulo="O documento" ajuda="Só os que valem em todas as lojas.">
          <Select id="caixa-documento" value={documentoId} onChange={(e) => setDocumentoId(e.target.value)} aria-describedby="caixa-documento-ajuda">
            <option value="">Escolha um</option>
            {outros.map((d) => (
              <option key={d.id} value={d.id}>
                {d.titulo}
              </option>
            ))}
          </Select>
        </Campo>
      )}
    </QuadroDoEnvio>
  );
}

const LIMITE_DO_RELATORIO = 8 * 1024 * 1024;
const recusaDoRelatorio = (f: File): string => recusaDoComprovante(f) || (f.size > LIMITE_DO_RELATORIO ? 'O arquivo passa de 8 MB. Tire a foto de novo ou mande um PDF menor.' : '');

export function ORelatorioDeImpacto({ voltarPara, aoFechar, aoGravar, aoErro }: DosDialogos) {
  const envio = useEnvio();
  const [arquivo, setArquivo] = useState<File | null>(null);
  return (
    <QuadroDoEnvio
      titulo="O relatório de impacto"
      confirmar="Guardar"
      pronto={!!arquivo}
      voltarPara={voltarPara}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() => arquivo && void envio.mandar({ nome: arquivo.name, tamanho: arquivo.size }, () => apiCaixa.guardarImpacto(arquivo), () => aoGravar('Relatório guardado.'), aoErro)}
    >
      <p className="break-words">Quem escreve é a empresa, com o advogado. Ele precisa dizer, no mínimo (Lei Geral de Proteção de Dados, artigo 38):</p>
      <ul className="list-disc space-y-1 pl-5">
        {O_RELATORIO_DIZ.map((t) => (
          <li key={t} className="break-words">
            {t}
          </li>
        ))}
      </ul>
      <CampoDoArquivo id="caixa-relatorio" rotulo="O relatório" dica="PDF ou foto, até 8 MB." aceita={ACEITA_COMPROVANTE} arquivo={arquivo} recusa={recusaDoRelatorio} aoEscolher={setArquivo} desligado={envio.enviando} />
      <Dica>O Regem guarda o arquivo. Ele não lê nem confere o que está escrito.</Dica>
    </QuadroDoEnvio>
  );
}
