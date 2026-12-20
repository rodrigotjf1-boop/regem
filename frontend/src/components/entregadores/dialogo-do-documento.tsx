'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import { apiEntregadores, type DocumentoDoMotofrete } from '@/lib/api-entregadores';
import { toast } from '@/lib/toast';
import { CampoDeArquivo } from './campo-de-arquivo';
import { NO_ITEM } from './textos';
import { TITULO_DO_ITEM, pastaDeQuem, semAValidade, tituloDoItem, validadeDoItem, type DonoDaPasta } from './textos-da-pasta';
import { useAcao } from './use-acao';

// CONFERIR UM DOCUMENTO DA PASTA DO MOTOFRETE [proposta: o protótipo mostra a pasta conferida, sem o caminho de conferir]: a
// validade (obrigatória na CNH e na inspeção), o arquivo (opcional) e o "Tirar a conferência", que pede a confirmação ali mesmo
// porque o arquivo guardado sai junto. O servidor confere de novo a validade e o arquivo, pelos bytes.
export function DialogoDoDocumento({
  colaboradorId,
  substitutoId,
  dono,
  documento: d,
  aoFechar,
  aoMudar,
}: {
  colaboradorId: string;
  substitutoId?: string;
  dono: DonoDaPasta;
  documento: DocumentoDoMotofrete;
  aoFechar: () => void;
  aoMudar: () => void;
}) {
  const [venceEm, setVenceEm] = useState(d.venceEm ?? '');
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [tirando, setTirando] = useState(false);
  const { ocupado, erro, setErro, fazer } = useAcao<'salvar' | 'tirar' | 'baixar'>();
  const validade = validadeDoItem(d.item);
  const conferido = d.situacao !== 'falta';
  // O servidor guarda o arquivo só enquanto a validade é a mesma: com outra, ele é do documento antigo e sai.
  const arquivoSai = d.temArquivo && !arquivo && validade !== 'nenhuma' && venceEm !== (d.venceEm ?? '');

  const salvar = () => {
    if (validade === 'obrigatoria' && !venceEm) {
      setErro(semAValidade(d.item));
      return;
    }
    void fazer(
      'salvar',
      async () => {
        await apiEntregadores.conferirDocumento(colaboradorId, d.item, {
          ...(validade !== 'nenhuma' && venceEm ? { venceEm } : {}),
          ...(substitutoId ? { substitutoId } : {}),
          ...(arquivo ? { arquivo } : {}),
        });
        toast.success('Documento conferido.');
        aoMudar();
      },
      'Não deu para salvar a conferência. Tente de novo.',
    );
  };
  const tirar = () =>
    void fazer(
      'tirar',
      async () => {
        await apiEntregadores.tirarDocumento(colaboradorId, d.item, substitutoId);
        toast.success('Conferência tirada: o item volta a faltar na pasta.');
        aoMudar();
      },
      'Não deu para tirar a conferência. Tente de novo.',
    );
  const baixar = () =>
    void fazer(
      'baixar',
      async () => {
        const a = await apiEntregadores.arquivoDoDocumento(colaboradorId, d.item, substitutoId);
        baixarAnexo(a.blob, a.nome ?? `${d.item}.pdf`);
      },
      'Não deu para baixar o arquivo. Tente de novo.',
    );

  return (
    <Dialogo
      titulo={NO_ITEM[d.item].titulo}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      voltarPara="pasta-do-motofrete"
      rodape={
        tirando ? (
          <>
            <Button type="button" variant="outline" disabled={!!ocupado} onClick={() => setTirando(false)}>
              Voltar
            </Button>
            <Button type="button" variant="destructive" disabled={!!ocupado} onClick={tirar}>
              {ocupado === 'tirar' ? 'Tirando…' : 'Tirar a conferência'}
            </Button>
          </>
        ) : (
          <>
            {conferido && (
              <Button type="button" variant="outline" className="mr-auto" disabled={!!ocupado} onClick={() => setTirando(true)}>
                Tirar a conferência
              </Button>
            )}
            <Button type="button" variant="outline" disabled={!!ocupado} onClick={aoFechar}>
              Cancelar
            </Button>
            <Button type="button" disabled={!!ocupado} onClick={salvar}>
              {ocupado === 'salvar' ? 'Salvando…' : 'Salvar'}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-3 text-sm">
        <p className="m-0 break-words font-semibold">
          {tituloDoItem(d)} · {dono.ehSubstituto ? `${dono.nome}, o substituto` : pastaDeQuem(dono)}
        </p>
        {tirando ? (
          <p className="m-0 break-words" role="status">
            O item volta a faltar na pasta{d.temArquivo ? ', e o arquivo guardado é apagado' : ''}.
          </p>
        ) : (
          <>
            <p className={`m-0 break-words ${texto2}`}>{TITULO_DO_ITEM[d.item]?.conferir}</p>
            {validade !== 'nenhuma' && (
              <div className="space-y-1">
                <Label htmlFor="documento-vence">{validade === 'obrigatoria' ? 'Vale até' : 'Vale até (se tiver validade)'}</Label>
                <Input
                  id="documento-vence"
                  type="date"
                  value={venceEm}
                  required={validade === 'obrigatoria'}
                  disabled={!!ocupado}
                  onChange={(e) => {
                    setVenceEm(e.target.value);
                    setErro('');
                  }}
                  className="min-w-0 max-w-xs"
                  data-foco-inicial
                />
              </div>
            )}
            <CampoDeArquivo
              id="documento-arquivo"
              rotulo={d.temArquivo ? 'Trocar o arquivo (PDF ou foto, opcional)' : 'Arquivo (PDF ou foto, opcional)'}
              arquivo={arquivo}
              aoEscolher={setArquivo}
              desligado={!!ocupado}
            />
            {arquivoSai && (
              <p className="m-0 break-words" role="status">
                Com outra validade, o arquivo guardado sai: ele é do documento antigo. Anexe o novo, se quiser guardar.
              </p>
            )}
            {d.temArquivo && (
              <Button type="button" variant="outline" size="sm" disabled={!!ocupado} onClick={baixar}>
                {ocupado === 'baixar' ? 'Baixando…' : 'Ver o arquivo guardado'}
              </Button>
            )}
          </>
        )}
        {erro && (
          <p className="m-0 break-words font-semibold text-destructive" role="alert">
            {erro}
          </p>
        )}
      </div>
    </Dialogo>
  );
}
