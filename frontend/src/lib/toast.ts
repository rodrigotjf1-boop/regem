// Toast global via pub/sub singleton — chamável de qualquer lugar (sem hook/context):
//   import { toast } from '@/lib/toast'; toast.success('Ficha salva');
export type ToastType = 'success' | 'error' | 'info';
/** Um botão no aviso (ex.: "Desfazer"): clicar fecha o aviso e chama `aoClicar`. */
export type AcaoDoToast = { rotulo: string; aoClicar: () => void };
export type ToastItem = { id: number; type: ToastType; msg: string; acao?: AcaoDoToast };

type Listener = (items: ToastItem[]) => void;

let items: ToastItem[] = [];
const listeners = new Set<Listener>();
let seq = 1;

function emitir() {
  for (const l of listeners) l(items);
}

export function subscribe(l: Listener) {
  listeners.add(l);
  l(items);
  return () => {
    listeners.delete(l);
  };
}

export function dismiss(id: number) {
  items = items.filter((i) => i.id !== id);
  emitir();
}

function push(type: ToastType, msg: string, timeout: number, acao?: AcaoDoToast) {
  const id = seq++;
  items = [...items, { id, type, msg, ...(acao ? { acao } : {}) }];
  emitir();
  if (timeout > 0) setTimeout(() => dismiss(id), timeout);
  return id;
}

export const toast = {
  success: (msg: string, timeout = 4000) => push('success', msg, timeout),
  error: (msg: string, timeout = 6000) => push('error', msg, timeout),
  info: (msg: string, timeout = 4000) => push('info', msg, timeout),
  /** Aviso com um botão (ex.: "Desfazer" do "Pausar em todos" do catálogo); fica mais tempo para dar tempo de clicar. */
  comAcao: (type: ToastType, msg: string, acao: AcaoDoToast, timeout = 10000) => push(type, msg, timeout, acao),
};
