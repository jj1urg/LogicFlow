import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileCode2,
  FilePlus2,
  GripVertical,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  buildAutoSymbolPins,
  computeAutoSymbolSize,
  resolveCircuitSymbolPins,
} from '../core/catalog';
import {
  exportDotGraph,
  exportJsonNetlist,
  exportVerilog,
  HdlSourceFile,
  ImportOptions,
  inferTopModuleName,
  inspectHdlSourceFile,
  listModuleNamesInFiles,
} from '../core/hdl';
import { SAMPLE_VERILOG_SNIPPET } from '../core/samples';
import {
  CircuitDocument,
  GateInstance,
  ModuleSymbolConfig,
  ModuleSymbolPin,
  PinSide,
  ProjectDocument,
} from '../core/types';
import { OverbarText, SvgOverbarSpans } from './OverbarText';

// --- 1. Verilog / SystemVerilog Multi-File Import Modal ---

export const VerilogImportModal: React.FC<{
  onClose: () => void;
  onImportFiles: (
    files: HdlSourceFile[],
    options?: Pick<ImportOptions, 'topModuleName' | 'projectName'>,
  ) => string[];
}> = ({ onClose, onImportFiles }) => {
  const [files, setFiles] = useState<HdlSourceFile[]>([
    { name: 'sample.sv', content: SAMPLE_VERILOG_SNIPPET },
  ]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [projectName, setProjectName] = useState('');
  const [selectedTopModule, setSelectedTopModule] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  const safeIdx = Math.min(activeIdx, Math.max(0, files.length - 1));
  const activeFile = files[safeIdx] ?? { name: 'untitled.sv', content: '' };
  const detectedModules = useMemo(() => listModuleNamesInFiles(files), [files]);
  const inferredTop = useMemo(() => inferTopModuleName(files), [files]);

  const loadFileList = (fileList: FileList | File[], append: boolean) => {
    const arr = Array.from(fileList);
    if (arr.length === 0) return;
    void Promise.all(
      arr.map(async (f) => ({
        name: f.name,
        content: await f.text(),
      })),
    ).then((loaded) => {
      const accepted: HdlSourceFile[] = [];
      const skippedMsgs: string[] = [];
      for (const item of loaded) {
        const check = inspectHdlSourceFile(item);
        if (check.valid) {
          accepted.push(item);
        } else {
          skippedMsgs.push(`"${item.name}" を除外しました（${check.reason ?? '未対応形式'}）`);
        }
      }

      if (accepted.length === 0) {
        setError(
          skippedMsgs.length === 1
            ? skippedMsgs[0]
            : `選択された ${loaded.length} ファイルはいずれも有効な Verilog/SystemVerilog ではありませんでした（${skippedMsgs.slice(0, 3).join(' / ')}）。`,
        );
        return;
      }

      setFiles((prev) => {
        if (!append) {
          setActiveIdx(0);
          return accepted;
        }
        // Replace existing files with the same name, append new ones
        const next = [...prev];
        for (const item of accepted) {
          const dupIdx = next.findIndex((x) => x.name === item.name);
          if (dupIdx !== -1) next[dupIdx] = item;
          else next.push(item);
        }
        setActiveIdx(next.length - 1);
        return next;
      });
      setError(null);
      setWarnings(skippedMsgs);
    });
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>, append: boolean) => {
    if (e.target.files && e.target.files.length > 0) {
      loadFileList(e.target.files, append);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      // If only untouched sample is present, replace it; otherwise append!
      const isDefaultSample =
        files.length === 1 &&
        files[0].name === 'sample.sv' &&
        files[0].content === SAMPLE_VERILOG_SNIPPET;
      loadFileList(e.dataTransfer.files, !isDefaultSample);
    }
  };

  const handleUpdateActiveContent = (content: string) => {
    setFiles((prev) => prev.map((f, idx) => (idx === safeIdx ? { ...f, content } : f)));
  };

  const handleRemoveFile = (idx: number) => {
    setFiles((prev) => {
      if (prev.length <= 1) return [{ name: 'untitled.sv', content: '' }];
      const next = prev.filter((_, i) => i !== idx);
      setActiveIdx((cur) => Math.min(cur, next.length - 1));
      return next;
    });
  };

  const handleAddEmptyTab = () => {
    setFiles((prev) => {
      const next = [...prev, { name: `module_${prev.length + 1}.sv`, content: '' }];
      setActiveIdx(next.length - 1);
      return next;
    });
  };

  const handleImport = () => {
    try {
      setError(null);
      const warns = onImportFiles(files, {
        topModuleName: selectedTopModule || undefined,
        projectName: projectName.trim() || undefined,
      });
      setWarnings(warns);
      if (warns.length === 0) onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className={`modal-card wide ${isDragOver ? 'modal-drop-active' : ''}`}
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragOver(true);
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={handleDrop}
      >
        <div className="modal-header">
          <div className="modal-title">
            <FileCode2 size={16} /> Verilog / SystemVerilog インポート（複数ファイル対応）
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">
          <p className="muted-text">
            1 つまたは複数の <code>.v</code> / <code>.sv</code>{' '}
            ファイルをまとめて読み込みます（ドラッグ＆ドロップ対応）。別ファイルに定義されたモジュール同士も自動で相互解決し、未定義の外部モジュールのみ仮モジュール
            (Stub) を生成します。
          </p>
          <div className="modal-actions-inline">
            <label className="pill-btn active-blue">
              <Upload size={13} /> <span>.v / .sv を選択（複数可）</span>
              <input
                type="file"
                accept=".v,.sv,.vh,.svh,.txt"
                multiple
                style={{ display: 'none' }}
                onChange={(e) => handleFileInput(e, false)}
              />
            </label>
            <label className="pill-btn">
              <FilePlus2 size={13} /> <span>ファイルを追加</span>
              <input
                type="file"
                accept=".v,.sv,.vh,.svh,.txt"
                multiple
                style={{ display: 'none' }}
                onChange={(e) => handleFileInput(e, true)}
              />
            </label>
            <button className="pill-btn" onClick={handleAddEmptyTab}>
              新規タブ追加
            </button>
            <button
              className="pill-btn"
              onClick={() => {
                setFiles([{ name: 'sample.sv', content: SAMPLE_VERILOG_SNIPPET }]);
                setActiveIdx(0);
              }}
            >
              サンプル貼付
            </button>
          </div>

          <div className="hdl-import-meta-row">
            <label className="hdl-meta-field">
              <span>HDL プロジェクト名</span>
              <input
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder={selectedTopModule || detectedModules[0]?.name || '自動（トップ名）'}
              />
            </label>
            <label className="hdl-meta-field">
              <span>トップモジュール指定</span>
              <select
                value={selectedTopModule}
                onChange={(e) => setSelectedTopModule(e.target.value)}
              >
                <option value="">
                  自動判定{inferredTop ? `（推定: ${inferredTop}）` : '（ルートモジュール）'}
                </option>
                {detectedModules.map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name} ({m.fileName})
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="hdl-file-tabs" role="tablist">
            {files.map((f, idx) => (
              <div
                key={`${f.name}-${idx}`}
                className={`hdl-import-tab ${idx === safeIdx ? 'active' : ''}`}
                onClick={() => setActiveIdx(idx)}
              >
                <span className="hdl-import-tab-name">{f.name}</span>
                <span className="hdl-import-tab-lines">
                  {f.content ? f.content.split(/\r?\n/).length : 0}行
                </span>
                {files.length > 1 && (
                  <button
                    className="tab-close"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveFile(idx);
                    }}
                    title="このファイルをリストから除外"
                  >
                    <Trash2 size={11} />
                  </button>
                )}
              </div>
            ))}
          </div>

          <textarea
            className="code-textarea"
            value={activeFile.content}
            onChange={(e) => handleUpdateActiveContent(e.target.value)}
            spellCheck={false}
            placeholder="ここに Verilog / SystemVerilog コードを記述するか、複数の .v / .sv ファイルをドロップしてください..."
          />
          {error && <div className="error-banner">{error}</div>}
          {warnings.length > 0 && (
            <div className="warn-banner">
              <strong>インポート完了（通知）:</strong>
              <ul>
                {warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <div className="modal-footer">
          <span className="muted-text" style={{ marginRight: 'auto' }}>
            読込対象: {files.length} ファイル
          </span>
          <button className="pill-btn" onClick={onClose}>
            閉じる
          </button>
          <button className="pill-btn active-green" onClick={handleImport}>
            {files.length > 1
              ? `${files.length} ファイルをまとめてインポート`
              : '回路としてインポート'}
          </button>
        </div>
      </div>
    </div>
  );
};

// --- 2. Netlist Export Modal ---

export const NetlistExportModal: React.FC<{
  project: ProjectDocument;
  circuitId: string;
  onClose: () => void;
  onCopied: () => void;
}> = ({ project, circuitId, onClose, onCopied }) => {
  const [format, setFormat] = useState<'verilog' | 'json' | 'dot'>('verilog');

  const content = useMemo(() => {
    if (format === 'verilog') return exportVerilog(project, circuitId);
    if (format === 'json') return exportJsonNetlist(project, circuitId);
    return exportDotGraph(project, circuitId);
  }, [format, project, circuitId]);

  const ext = format === 'verilog' ? 'v' : format === 'json' ? 'netlist.json' : 'dot';
  const circuitName = project.circuits[circuitId]?.name || 'circuit';

  const handleDownload = () => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${circuitName}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopy = () => {
    void navigator.clipboard.writeText(content).then(onCopied);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">ネットリスト エクスポート ({circuitName})</div>
          <button className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">
          <div className="tab-pills">
            <button
              className={`pill-btn ${format === 'verilog' ? 'active-blue' : ''}`}
              onClick={() => setFormat('verilog')}
            >
              Verilog HDL (.v)
            </button>
            <button
              className={`pill-btn ${format === 'json' ? 'active-blue' : ''}`}
              onClick={() => setFormat('json')}
            >
              構造化 JSON Netlist
            </button>
            <button
              className={`pill-btn ${format === 'dot' ? 'active-blue' : ''}`}
              onClick={() => setFormat('dot')}
            >
              Graphviz DOT (.dot)
            </button>
          </div>
          <textarea className="code-textarea" value={content} readOnly spellCheck={false} />
        </div>
        <div className="modal-footer">
          <button className="pill-btn" onClick={handleCopy}>
            <Copy size={13} /> コピー
          </button>
          <button className="pill-btn active-blue" onClick={handleDownload}>
            <Download size={13} /> ダウンロード
          </button>
        </div>
      </div>
    </div>
  );
};

// --- 3. Module Symbol Editor Modal ---

const SYMBOL_SIDES: { side: PinSide; label: string; orderHint: string }[] = [
  { side: 'left', label: '左 (Left)', orderHint: '上から順' },
  { side: 'right', label: '右 (Right)', orderHint: '上から順' },
  { side: 'top', label: '上 (Top)', orderHint: '左から順' },
  { side: 'bottom', label: '下 (Bottom)', orderHint: '左から順' },
];

function groupPinsBySide(list: ModuleSymbolPin[]): Record<PinSide, ModuleSymbolPin[]> {
  const groups: Record<PinSide, ModuleSymbolPin[]> = {
    left: [],
    right: [],
    top: [],
    bottom: [],
  };
  const sorted = [...list].sort((a, b) => a.order - b.order);
  for (const p of sorted) {
    groups[p.side].push({ ...p });
  }
  return groups;
}

function flattenSideGroups(groups: Record<PinSide, ModuleSymbolPin[]>): ModuleSymbolPin[] {
  const result: ModuleSymbolPin[] = [];
  let order = 0;
  for (const { side } of SYMBOL_SIDES) {
    for (const p of groups[side]) {
      result.push({ ...p, side, order: order++ });
    }
  }
  return result;
}

export const SymbolEditorModal: React.FC<{
  circuit: CircuitDocument;
  onClose: () => void;
  onSave: (config: ModuleSymbolConfig) => void;
  onResetToAuto: () => void;
}> = ({ circuit, onClose, onSave, onResetToAuto }) => {
  const initialPins = useMemo(() => resolveCircuitSymbolPins(circuit), [circuit]);
  const initialAutoSize = useMemo(() => computeAutoSymbolSize(initialPins, 'live'), [initialPins]);

  const [width, setWidth] = useState(circuit.symbolConfig?.width ?? initialAutoSize.width);
  const [height, setHeight] = useState(circuit.symbolConfig?.height ?? initialAutoSize.height);
  const [groups, setGroups] = useState<Record<PinSide, ModuleSymbolPin[]>>(() =>
    groupPinsBySide(initialPins),
  );
  const [mode, setMode] = useState<'auto' | 'custom'>(circuit.symbolConfig ? 'custom' : 'auto');
  const [focusedInputId, setFocusedInputId] = useState<string | null>(null);
  const [dragPinId, setDragPinId] = useState<string | null>(null);
  const [dropSide, setDropSide] = useState<PinSide | null>(null);
  const [dropRowHint, setDropRowHint] = useState<{
    portGateId: string;
    position: 'before' | 'after';
  } | null>(null);

  const flatPins = useMemo(() => flattenSideGroups(groups), [groups]);
  const hasSavedCustomConfig = Boolean(circuit.symbolConfig);
  const canResetToAuto = mode === 'custom';

  const updatePinName = (side: PinSide, portGateId: string, name: string) => {
    setGroups((prev) => ({
      ...prev,
      [side]: prev[side].map((p) => (p.portGateId === portGateId ? { ...p, name } : p)),
    }));
    setMode('custom');
  };

  const movePinToSide = (
    portGateId: string,
    targetSide: PinSide,
    targetPinId?: string,
    position: 'before' | 'after' = 'after',
  ) => {
    let moving: ModuleSymbolPin | null = null;
    const next: Record<PinSide, ModuleSymbolPin[]> = {
      left: [],
      right: [],
      top: [],
      bottom: [],
    };
    for (const { side } of SYMBOL_SIDES) {
      for (const p of groups[side]) {
        if (p.portGateId === portGateId) {
          moving = { ...p, side: targetSide };
        } else {
          next[side].push(p);
        }
      }
    }
    if (!moving) return;

    const list = next[targetSide];
    if (targetPinId) {
      const idx = list.findIndex((p) => p.portGateId === targetPinId);
      if (idx >= 0) {
        const insertIdx = position === 'before' ? idx : idx + 1;
        list.splice(insertIdx, 0, moving);
      } else {
        list.push(moving);
      }
    } else {
      list.push(moving);
    }

    const prevOrder = SYMBOL_SIDES.flatMap(({ side }) =>
      groups[side].map((p) => `${side}:${p.portGateId}`),
    ).join(',');
    const nextOrder = SYMBOL_SIDES.flatMap(({ side }) =>
      next[side].map((p) => `${side}:${p.portGateId}`),
    ).join(',');
    if (prevOrder === nextOrder) return;

    setGroups(next);
    setMode('custom');
  };

  const stepPinOrder = (side: PinSide, portGateId: string, delta: -1 | 1) => {
    const list = [...groups[side]];
    const idx = list.findIndex((p) => p.portGateId === portGateId);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= list.length) return;
    const [item] = list.splice(idx, 1);
    list.splice(nextIdx, 0, item);
    setGroups({ ...groups, [side]: list });
    setMode('custom');
  };

  const handleResetToAuto = () => {
    const autoPins = buildAutoSymbolPins(circuit);
    const autoSize = computeAutoSymbolSize(autoPins, 'live');
    setGroups(groupPinsBySide(autoPins));
    setWidth(autoSize.width);
    setHeight(autoSize.height);
    setMode('auto');
  };

  const handleSave = () => {
    if (mode === 'auto') {
      if (hasSavedCustomConfig) {
        onResetToAuto();
      }
      onClose();
      return;
    }
    onSave({ width, height, pins: flatPins });
    onClose();
  };

  const clearDragState = () => {
    setDragPinId(null);
    setDropSide(null);
    setDropRowHint(null);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-row">
            <span className="modal-title">
              モジュールシンボル定義 — <OverbarText text={circuit.name} />
            </span>
            <span className={`symbol-mode-pill ${mode}`}>
              {mode === 'custom' ? 'カスタム定義' : '自動定義（XY座標・向きに連動）'}
            </span>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">
          <p className="muted-text">
            端子をつかんで同じグループ内で並び替えたり、別の配置辺グループ（左／右／上／下）へドロップして配置を変更できます。未変更時はキャンバス上の
            IN/OUT 座標（Y→X昇順）と端子向きから自動定義されます。
          </p>
          <div className="symbol-editor-grid">
            <div className="symbol-editor-controls">
              <div className="symbol-size-row">
                <div className="field-row">
                  <label>シンボル幅 (px)</label>
                  <input
                    type="number"
                    step={20}
                    min={100}
                    max={480}
                    value={width}
                    onChange={(e) => {
                      const nextW = Math.max(100, Number(e.target.value) || 160);
                      if (nextW !== width) {
                        setWidth(nextW);
                        setMode('custom');
                      }
                    }}
                  />
                </div>
                <div className="field-row">
                  <label>シンボル高さ (px)</label>
                  <input
                    type="number"
                    step={20}
                    min={80}
                    max={400}
                    value={height}
                    onChange={(e) => {
                      const nextH = Math.max(80, Number(e.target.value) || 120);
                      if (nextH !== height) {
                        setHeight(nextH);
                        setMode('custom');
                      }
                    }}
                  />
                </div>
              </div>

              {flatPins.length === 0 ? (
                <div className="warn-banner">
                  この回路にはまだ「モジュール入力 (IN)」または「モジュール出力
                  (OUT)」が配置されていません。
                </div>
              ) : (
                <div className="symbol-side-groups">
                  {SYMBOL_SIDES.map(({ side, label, orderHint }) => {
                    const list = groups[side];
                    const isGroupDrop = dropSide === side;
                    return (
                      <div
                        key={side}
                        className={`symbol-side-group ${isGroupDrop ? 'drop-target' : ''}`}
                        onDragOver={(e) => {
                          if (!dragPinId) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (dropSide !== side) setDropSide(side);
                        }}
                        onDragLeave={(e) => {
                          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                            if (dropSide === side) setDropSide(null);
                            setDropRowHint((prev) =>
                              prev && list.some((p) => p.portGateId === prev.portGateId)
                                ? null
                                : prev,
                            );
                          }
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          const fromId =
                            e.dataTransfer.getData('application/logicflow-symbol-pin') || dragPinId;
                          if (fromId) {
                            movePinToSide(fromId, side);
                          }
                          clearDragState();
                        }}
                      >
                        <div className="symbol-side-group-hdr">
                          <span className="symbol-side-title">{label}</span>
                          <span className="symbol-side-meta">
                            {list.length}本 · {orderHint}
                          </span>
                        </div>

                        {list.length === 0 ? (
                          <div className="symbol-side-empty">ここに端子をドラッグ＆ドロップ</div>
                        ) : (
                          <div className="symbol-pin-list">
                            {list.map((p, idx) => {
                              const isDragging = dragPinId === p.portGateId;
                              const isBefore =
                                dropRowHint?.portGateId === p.portGateId &&
                                dropRowHint.position === 'before';
                              const isAfter =
                                dropRowHint?.portGateId === p.portGateId &&
                                dropRowHint.position === 'after';
                              return (
                                <div
                                  key={p.portGateId}
                                  className={`symbol-pin-row ${isDragging ? 'dragging-pin' : ''} ${isBefore ? 'drop-before' : ''} ${isAfter ? 'drop-after' : ''}`}
                                  draggable={focusedInputId !== p.portGateId}
                                  onDragStart={(e) => {
                                    const tag = (e.target as HTMLElement).tagName;
                                    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'BUTTON') {
                                      e.preventDefault();
                                      return;
                                    }
                                    e.dataTransfer.setData(
                                      'application/logicflow-symbol-pin',
                                      p.portGateId,
                                    );
                                    e.dataTransfer.effectAllowed = 'move';
                                    setDragPinId(p.portGateId);
                                  }}
                                  onDragOver={(e) => {
                                    if (!dragPinId || dragPinId === p.portGateId) return;
                                    e.preventDefault();
                                    e.stopPropagation();
                                    e.dataTransfer.dropEffect = 'move';
                                    const rect = e.currentTarget.getBoundingClientRect();
                                    const position: 'before' | 'after' =
                                      e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                                    if (dropSide !== side) setDropSide(side);
                                    setDropRowHint((prev) =>
                                      prev &&
                                      prev.portGateId === p.portGateId &&
                                      prev.position === position
                                        ? prev
                                        : { portGateId: p.portGateId, position },
                                    );
                                  }}
                                  onDrop={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    const fromId =
                                      e.dataTransfer.getData('application/logicflow-symbol-pin') ||
                                      dragPinId;
                                    if (fromId && fromId !== p.portGateId) {
                                      const rect = e.currentTarget.getBoundingClientRect();
                                      const position: 'before' | 'after' =
                                        e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                                      movePinToSide(fromId, side, p.portGateId, position);
                                    }
                                    clearDragState();
                                  }}
                                  onDragEnd={clearDragState}
                                >
                                  <span
                                    className="symbol-pin-grip"
                                    title="ドラッグして並び替え・別グループへ移動"
                                  >
                                    <GripVertical size={13} />
                                  </span>
                                  <span className={`dir-tag ${p.dir}`}>{p.dir.toUpperCase()}</span>
                                  <input
                                    className="symbol-pin-name-input"
                                    value={p.name}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onFocus={() => setFocusedInputId(p.portGateId)}
                                    onBlur={() => setFocusedInputId(null)}
                                    onChange={(e) =>
                                      updatePinName(side, p.portGateId, e.target.value)
                                    }
                                    placeholder="例: ~{RST}"
                                  />
                                  <span className="symbol-pin-bw">{p.bitWidth}b</span>
                                  <select
                                    className="symbol-pin-side-select"
                                    value={side}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onChange={(e) =>
                                      movePinToSide(p.portGateId, e.target.value as PinSide)
                                    }
                                    title="配置辺を変更"
                                    aria-label={`${p.name} の配置辺`}
                                  >
                                    <option value="left">左</option>
                                    <option value="right">右</option>
                                    <option value="top">上</option>
                                    <option value="bottom">下</option>
                                  </select>
                                  <div className="symbol-pin-step-btns">
                                    <button
                                      type="button"
                                      className="palette-act-btn"
                                      disabled={idx === 0}
                                      onClick={() => stepPinOrder(side, p.portGateId, -1)}
                                      title="1つ前へ移動"
                                    >
                                      <ChevronUp size={12} />
                                    </button>
                                    <button
                                      type="button"
                                      className="palette-act-btn"
                                      disabled={idx === list.length - 1}
                                      onClick={() => stepPinOrder(side, p.portGateId, 1)}
                                      title="1つ後ろへ移動"
                                    >
                                      <ChevronDown size={12} />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Live Symbol Preview */}
            <div className="symbol-preview-box">
              <svg width="260" height="220" viewBox="-130 -110 260 220">
                <rect
                  x={-Math.min(100, width / 2)}
                  y={-Math.min(80, height / 2)}
                  width={Math.min(200, width)}
                  height={Math.min(160, height)}
                  rx={10}
                  fill="#162033"
                  stroke="#38bdf8"
                  strokeWidth={2}
                />
                <text
                  x="0"
                  y="4"
                  textAnchor="middle"
                  fill="#e2e8f0"
                  fontSize="12"
                  fontWeight="700"
                  fontFamily="monospace"
                >
                  <SvgOverbarSpans text={circuit.name} />
                </text>
                {(['left', 'right', 'top', 'bottom'] as PinSide[]).map((side) => {
                  const list = groups[side];
                  const bw = Math.min(100, width / 2);
                  const bh = Math.min(80, height / 2);
                  return list.map((p, i) => {
                    const offset = (i - (list.length - 1) / 2) * 24;
                    const cx = side === 'left' ? -bw : side === 'right' ? bw : offset;
                    const cy = side === 'top' ? -bh : side === 'bottom' ? bh : offset;
                    return (
                      <g key={p.portGateId}>
                        <circle
                          cx={cx}
                          cy={cy}
                          r={4.5}
                          fill={p.dir === 'in' ? '#22c55e' : '#38bdf8'}
                        />
                        <text
                          x={side === 'left' ? cx + 8 : side === 'right' ? cx - 8 : cx}
                          y={side === 'top' ? cy + 14 : side === 'bottom' ? cy - 10 : cy + 3}
                          textAnchor={
                            side === 'left' ? 'start' : side === 'right' ? 'end' : 'middle'
                          }
                          fill="#cbd5e1"
                          fontSize="9.5"
                          fontFamily="monospace"
                        >
                          <SvgOverbarSpans text={p.name} />
                        </text>
                      </g>
                    );
                  });
                })}
              </svg>
            </div>
          </div>
        </div>
        <div className="modal-footer symbol-modal-footer">
          <div className="symbol-footer-left">
            {canResetToAuto && (
              <button
                type="button"
                className="pill-btn"
                onClick={handleResetToAuto}
                title="カスタム設定を解除し、キャンバス座標（Y→X昇順）と端子向きによる自動定義へ戻します"
              >
                <RotateCcw size={13} />
                <span>自動定義に戻す</span>
              </button>
            )}
          </div>
          <div className="symbol-footer-right">
            <button className="pill-btn" onClick={onClose}>
              キャンセル
            </button>
            <button className="pill-btn active-green" onClick={handleSave}>
              {mode === 'auto' && hasSavedCustomConfig ? '自動定義で保存' : 'シンボル設定を保存'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

// --- 4. RAM / ROM Hex Memory Editor Modal ---

export const MemoryEditorModal: React.FC<{
  gate: GateInstance;
  liveRam?: number[];
  onClose: () => void;
  onSave: (memoryData: number[]) => void;
}> = ({ gate, liveRam, onClose, onSave }) => {
  const addrBits = Math.max(1, Math.min(8, gate.props.addrBits ?? 4));
  const dataBits = Math.max(1, Math.min(16, gate.props.dataBits ?? 4));
  const size = 1 << addrBits;
  const maxVal = (1 << dataBits) - 1;
  const hexDigits = Math.ceil(dataBits / 4);

  const [cells, setCells] = useState<number[]>(() => {
    const base = liveRam ?? gate.props.memoryData ?? [];
    return Array.from({ length: size }, (_, i) => (base[i] ?? 0) & maxVal);
  });

  const updateCell = (idx: number, raw: string) => {
    const parsed = parseInt(raw, 16);
    setCells((prev) => {
      const next = prev.slice();
      next[idx] = Number.isNaN(parsed) ? 0 : parsed & maxVal;
      return next;
    });
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">
            {gate.type} HEX エディタ — <OverbarText text={gate.label || gate.id} /> ({size} ×{' '}
            {dataBits} bit)
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">
          <div className="modal-actions-inline">
            <button className="pill-btn" onClick={() => setCells(new Array(size).fill(0))}>
              全て 0 クリア
            </button>
            <button
              className="pill-btn"
              onClick={() => setCells(Array.from({ length: size }, (_, i) => i & maxVal))}
            >
              0, 1, 2... 連番
            </button>
          </div>
          <div className="hex-grid">
            {cells.map((val, idx) => (
              <div key={idx} className="hex-cell">
                <span className="hex-addr">
                  0x{idx.toString(16).toUpperCase().padStart(2, '0')}
                </span>
                <input
                  value={val.toString(16).toUpperCase().padStart(hexDigits, '0')}
                  onChange={(e) => updateCell(idx, e.target.value)}
                />
              </div>
            ))}
          </div>
        </div>
        <div className="modal-footer">
          <button className="pill-btn" onClick={onClose}>
            キャンセル
          </button>
          <button
            className="pill-btn active-green"
            onClick={() => {
              onSave(cells);
              onClose();
            }}
          >
            メモリ内容を適用
          </button>
        </div>
      </div>
    </div>
  );
};

// --- 5. Keyboard Shortcuts Modal ---

export const ShortcutsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const rows: [string, string][] = [
    ['左クリック (端子 → 端子)', 'ワイヤーを接続（自由配線モード中は途中クリックで経由点追加）'],
    ['左クリック (スイッチ/ボタン/CLK)', 'リアルタイムに信号値をトグル・パルス操作'],
    ['ダブルクリック (モジュール)', 'モジュールの内部回路タブを開く'],
    ['ダブルクリック (ワイヤー)', 'ネットラベルを素早く設定'],
    ['右クリック', 'ネットラベル・回転・複製・表示モードなどのコンテキストメニュー'],
    ['ドラッグ (パーツ / 空き領域)', 'パーツの移動 / 範囲選択マーキー'],
    [
      'トラックパッド (二本指 / ピンチ)',
      '上下左右キャンバス移動 / キャンバス拡大縮小（ブラウザズーム抑止）',
    ],
    [
      'マウス (ホイール / 中ドラッグ or Space+ドラッグ)',
      'カーソル位置ズーム / キャンバス移動（下部バーでモード切替可）',
    ],
    ['R', '選択中のパーツを 90° 回転'],
    ['L', '選択中ワイヤーにネットラベル設定'],
    ['G', 'グリッド配線 / 自由配線モード切替'],
    ['F', '回路全体が収まるようにズーム調整'],
    ['Space (単押し) / S', 'クロック自動発振 ON/OFF / クロック1ステップ進める'],
    ['Ctrl+C / Ctrl+V / Ctrl+D', 'コピー / ペースト / 複製'],
    ['Ctrl+Z / Ctrl+Y (Ctrl+Shift+Z)', '元に戻す / やり直す'],
    ['Ctrl+A / Delete (Backspace)', '全選択 / 選択項目を削除'],
    ['Escape', '配線中キャンセル / 選択解除'],
  ];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">操作方法・キーボードショートカット</div>
          <button className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">
          <table className="shortcut-table">
            <tbody>
              {rows.map(([k, desc]) => (
                <tr key={k}>
                  <td>
                    <kbd>{k}</kbd>
                  </td>
                  <td>{desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
