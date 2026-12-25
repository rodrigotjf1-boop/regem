'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiNotasCompra } from '@/lib/api-notas-compra';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';
import { texto2 } from '@/components/ui/lista';
import { chaveDoCodigoDeBarras, limparChave, nomeDoFornecedor, problemaDaChave, rotuloDaNota, type LojaDasNotas, type NotaDetalhe } from '@/lib/notas-compra';

// BUSCAR UMA NOTA PELA CHAVE (NS-10): o caso do caminhão na porta — a nota ainda não chegou pela fila e quem confere quer vê-la.
// Digitando (o leitor USB "digita" a chave e o Enter) ou pela câmera, no código de barras do DANFE, quando o aparelho lê código
// de barras (o `BarcodeDetector` do navegador, como o Ponto de baixa). A SEFAZ deixa 20 por hora por loja: a dica mostra quantas
// ainda cabem, e o servidor reserva a vez na mesma instrução que confere o teto (V98). Presidente e gerente.

type Camera = { stream: MediaStream; rodando: boolean };

export function DialogoChave({
  lojas,
  unidadeInicial,
  aoFechar,
  aoAchar,
  aoMudar,
}: {
  /** As lojas com a busca ligada que a pessoa vê. */
  lojas: LojaDasNotas[];
  unidadeInicial: string;
  aoFechar: () => void;
  aoAchar: (nota: NotaDetalhe) => void;
  /** A busca gasta uma consulta da hora: a situação é lida de novo. */
  aoMudar: () => void;
}) {
  const [bruto, setBruto] = useState('');
  const [unidadeId, setUnidadeId] = useState(() => (lojas.some((l) => l.unidadeId === unidadeInicial) ? unidadeInicial : lojas.length === 1 ? lojas[0].unidadeId : ''));
  const [buscando, setBuscando] = useState(false);
  const [recado, setRecado] = useState<{ tom: 'erro' | 'info'; texto: string } | null>(null);
  const [camAtiva, setCamAtiva] = useState(false);
  const [camMsg, setCamMsg] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const cam = useRef<Camera | null>(null);

  const chave = limparChave(bruto);
  const problema = problemaDaChave(chave);
  const loja = lojas.find((l) => l.unidadeId === unidadeId) ?? null;
  const restam = loja?.consultasPelaChaveRestam ?? null;
  const pronto = !!chave && !problema && !!loja && restam !== 0 && !buscando;
  const suportaCam = typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;

  const desligarCamera = useCallback(() => {
    if (cam.current) {
      cam.current.rodando = false;
      cam.current.stream.getTracks().forEach((t) => t.stop());
    }
    cam.current = null;
    setCamAtiva(false);
  }, []);
  useEffect(() => () => desligarCamera(), [desligarCamera]);

  const ligarCamera = async () => {
    setCamMsg('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      const atual: Camera = { stream, rodando: true };
      cam.current = atual;
      setCamAtiva(true);
      if (video.current) {
        video.current.srcObject = stream;
        await video.current.play();
      }
      const Det = (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => { detect: (v: HTMLVideoElement) => Promise<{ rawValue?: string }[]> } }).BarcodeDetector;
      const det = new Det({ formats: ['code_128'] });
      const ler = async () => {
        if (!atual.rodando || !video.current) return;
        try {
          const codigos = await det.detect(video.current);
          const lida = codigos.map((c) => chaveDoCodigoDeBarras(String(c.rawValue ?? ''))).find((c): c is string => !!c);
          if (lida) {
            setBruto(lida);
            setRecado(null);
            desligarCamera();
            return;
          }
        } catch {
          /* quadro sem código */
        }
        if (atual.rodando) setTimeout(ler, 350);
      };
      void ler();
    } catch (e) {
      desligarCamera();
      setCamMsg(`Não consegui abrir a câmera (${e instanceof Error && e.message ? e.message : 'permissão negada'}). Digite a chave ou use o leitor.`);
    }
  };

  const buscar = async () => {
    if (!pronto) return;
    setBuscando(true);
    setRecado(null);
    try {
      const r = await apiNotasCompra.buscarPelaChave(chave, unidadeId);
      aoMudar();
      if (r.achou && r.nota) {
        toast.success(`Achei: ${rotuloDaNota(r.nota).toLowerCase()} de ${nomeDoFornecedor(r.nota)}.`);
        aoAchar(r.nota);
        return;
      }
      setRecado({ tom: 'info', texto: r.frase });
    } catch (e) {
      // A recusa antes da SEFAZ não gasta consulta; a que passou por ela gasta — a situação é lida de novo nos dois casos.
      if (e instanceof ApiError && e.status !== 400) aoMudar();
      setRecado({ tom: 'erro', texto: handleApiError(e, 'Não consegui buscar agora. Confira a internet e tente de novo.') });
    } finally {
      setBuscando(false);
    }
  };

  return (
    <Dialogo
      titulo="Buscar uma nota pela chave"
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={buscando} onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" disabled={!pronto} onClick={() => void buscar()}>
            {buscando ? 'Buscando na SEFAZ…' : 'Buscar'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <p>A chave está no DANFE, o papel que vem com a mercadoria: são 44 números, embaixo do código de barras.</p>
        {lojas.length > 1 && (
          <div className="space-y-1">
            <Label htmlFor="notas-chave-loja">Loja</Label>
            <Select id="notas-chave-loja" value={unidadeId} onChange={(e) => setUnidadeId(e.target.value)}>
              <option value="">Escolha a loja que recebeu</option>
              {lojas.map((l) => (
                <option key={l.unidadeId} value={l.unidadeId}>
                  {l.loja}
                </option>
              ))}
            </Select>
          </div>
        )}
        <div className="space-y-1">
          <Label htmlFor="notas-chave">Chave de acesso</Label>
          <Input
            id="notas-chave"
            className="font-mono"
            inputMode="numeric"
            maxLength={54}
            autoComplete="off"
            placeholder="0000 0000 0000 …"
            value={bruto}
            aria-describedby="notas-chave-dica"
            aria-invalid={!!problema && chave.length >= 44}
            onChange={(e) => {
              setBruto(e.target.value);
              setRecado(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void buscar();
              }
            }}
            data-foco-inicial
          />
          {problema && chave.length >= 44 && (
            <p className="text-destructive" role="alert">
              {problema}
            </p>
          )}
        </div>
        {suportaCam && (
          <div className="space-y-2">
            {/* O vídeo fica montado (escondido sem a câmera): o fluxo entra nele no mesmo clique. */}
            <video ref={video} hidden={!camAtiva} className="aspect-video w-full rounded-md bg-black object-cover" muted playsInline aria-label="Câmera lendo o código de barras" />
            {camAtiva ? (
              <Button type="button" variant="outline" size="sm" onClick={desligarCamera}>
                Fechar a câmera
              </Button>
            ) : (
              <Button type="button" variant="outline" size="sm" onClick={() => void ligarCamera()}>
                Ler o código de barras
              </Button>
            )}
            {camMsg && <p className={texto2}>{camMsg}</p>}
          </div>
        )}
        <p id="notas-chave-dica" className={texto2}>
          A SEFAZ deixa buscar até 20 notas por hora assim.
          {restam != null ? (restam === 0 ? ' Nesta hora, não cabe mais nenhuma nesta loja.' : ` Nesta hora, ainda ${restam === 1 ? 'cabe 1' : `cabem ${restam}`}.`) : ''} Sem a Ciência, chega só o resumo.
        </p>
        {recado && (
          <p className={recado.tom === 'erro' ? 'rounded-md bg-destructive/10 px-3 py-2' : 'rounded-md bg-info/10 px-3 py-2'} role={recado.tom === 'erro' ? 'alert' : 'status'}>
            {recado.texto}
          </p>
        )}
      </div>
    </Dialogo>
  );
}
