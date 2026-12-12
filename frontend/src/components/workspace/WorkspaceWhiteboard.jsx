import { useCallback, useEffect, useRef, useState } from 'react';
import {
  clearWorkspaceWhiteboard,
  getWorkspaceWhiteboard,
  saveWorkspaceWhiteboardState,
} from '../../api/client.js';
import { useAuth } from '../../state/AuthContext.jsx';

const COLOR_PALETTE = [
  { label: 'Slate', value: '#1e293b' },
  { label: 'Blue', value: '#2563eb' },
  { label: 'Green', value: '#16a34a' },
  { label: 'Red', value: '#dc2626' },
  { label: 'Purple', value: '#7c3aed' },
  { label: 'Amber', value: '#d97706' },
];

const STROKE_WIDTHS = [
  { label: 'Thin', value: 2 },
  { label: 'Medium', value: 4 },
  { label: 'Thick', value: 8 },
  { label: 'Bold', value: 14 },
];

function generateId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function getInitials(name) {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

function drawArrowHead(ctx, fromX, fromY, toX, toY, headLength = 12) {
  const dx = toX - fromX;
  const dy = toY - fromY;
  const angle = Math.atan2(dy, dx);
  ctx.beginPath();
  ctx.moveTo(toX, toY);
  ctx.lineTo(
    toX - headLength * Math.cos(angle - Math.PI / 6),
    toY - headLength * Math.sin(angle - Math.PI / 6),
  );
  ctx.moveTo(toX, toY);
  ctx.lineTo(
    toX - headLength * Math.cos(angle + Math.PI / 6),
    toY - headLength * Math.sin(angle + Math.PI / 6),
  );
  ctx.stroke();
}

function hitTestElement(el, x, y, threshold = 15) {
  if (el.type === 'pen' && el.points) {
    return el.points.some((p) => Math.hypot(p.x - x, p.y - y) <= threshold + (el.strokeWidth || 2));
  }
  if (el.type === 'line' || el.type === 'arrow') {
    const minX = Math.min(el.x1, el.x2) - threshold;
    const maxX = Math.max(el.x1, el.x2) + threshold;
    const minY = Math.min(el.y1, el.y2) - threshold;
    const maxY = Math.max(el.y1, el.y2) + threshold;
    if (x >= minX && x <= maxX && y >= minY && y <= maxY) {
      // Distance from point to line segment
      const dx = el.x2 - el.x1;
      const dy = el.y2 - el.y1;
      const len = Math.hypot(dx, dy);
      if (len === 0) return Math.hypot(x - el.x1, y - el.y1) <= threshold;
      const t = Math.max(0, Math.min(1, ((x - el.x1) * dx + (y - el.y1) * dy) / (len * len)));
      const projX = el.x1 + t * dx;
      const projY = el.y1 + t * dy;
      return Math.hypot(x - projX, y - projY) <= threshold + (el.strokeWidth || 2);
    }
    return false;
  }
  if (el.type === 'rectangle') {
    const rx = el.width < 0 ? el.x + el.width : el.x;
    const ry = el.height < 0 ? el.y + el.height : el.y;
    const rw = Math.abs(el.width);
    const rh = Math.abs(el.height);
    return x >= rx - threshold && x <= rx + rw + threshold && y >= ry - threshold && y <= ry + rh + threshold;
  }
  if (el.type === 'circle') {
    const rx = el.width < 0 ? el.x + el.width : el.x;
    const ry = el.height < 0 ? el.y + el.height : el.y;
    const rw = Math.abs(el.width);
    const rh = Math.abs(el.height);
    const cx = rx + rw / 2;
    const cy = ry + rh / 2;
    const r = Math.max(rw, rh) / 2;
    return Math.hypot(x - cx, y - cy) <= r + threshold;
  }
  if (el.type === 'text') {
    const fontSize = el.fontSize || 18;
    const textLen = (el.text || '').length;
    const approxW = textLen * fontSize * 0.6;
    return x >= el.x - threshold && x <= el.x + approxW + threshold && y >= el.y - fontSize - threshold && y <= el.y + threshold;
  }
  return false;
}

export default function WorkspaceWhiteboard({ workspaceId }) {
  const { user, socket } = useAuth();
  const canvasRef = useRef(null);
  const containerRef = useRef(null);

  const [whiteboard, setWhiteboard] = useState(null);
  const [elements, setElements] = useState([]);
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saveStatus, setSaveStatus] = useState('saved'); // 'saved' | 'saving' | 'unsaved' | 'error' | 'conflict'
  const [saveErrorMessage, setSaveErrorMessage] = useState('');

  // Realtime collaboration state
  const [collaborators, setCollaborators] = useState([]);
  const [remoteCursors, setRemoteCursors] = useState({});
  const [remoteLiveElements, setRemoteLiveElements] = useState({});
  const [isSocketConnected, setIsSocketConnected] = useState(Boolean(socket?.connected));

  const lastCursorEmitRef = useRef(0);
  const lastDrawLiveEmitRef = useRef(0);

  // Tool states
  const [tool, setTool] = useState('pen'); // 'pen' | 'eraser' | 'line' | 'arrow' | 'rectangle' | 'circle' | 'text' | 'pan'
  const [color, setColor] = useState('#1e293b');
  const [strokeWidth, setStrokeWidth] = useState(4);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });

  // Drawing in progress
  const [isDrawing, setIsDrawing] = useState(false);
  const [currentElement, setCurrentElement] = useState(null);
  const startPointRef = useRef({ x: 0, y: 0 });
  const isPanningRef = useRef(false);
  const lastPanPointRef = useRef({ x: 0, y: 0 });

  // Text tool inline input
  const [textInput, setTextInput] = useState(null); // { x, y, screenX, screenY, value }
  const textInputRef = useRef(null);

  // Clear confirmation dialog
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [isClearing, setIsClearing] = useState(false);

  // Auto-save debounce timer
  const autoSaveTimerRef = useRef(null);

  // Load whiteboard data
  const loadBoard = useCallback(async () => {
    setIsLoading(true);
    setLoadError('');
    try {
      const data = await getWorkspaceWhiteboard(workspaceId);
      setWhiteboard(data);
      const loadedElements = data.state?.elements || [];
      setElements(loadedElements);
      setUndoStack([]);
      setRedoStack([]);
      setSaveStatus('saved');
    } catch (err) {
      setLoadError(err.message || 'Failed to load workspace whiteboard.');
    } finally {
      setIsLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    loadBoard();
  }, [loadBoard]);

  // Socket.IO realtime whiteboard collaboration
  useEffect(() => {
    if (!socket || !workspaceId) return undefined;

    let active = true;

    const joinWhiteboardRoom = () => {
      socket.emit('whiteboard:join', { workspaceId, whiteboardId: whiteboard?._id }, (ack) => {
        if (!active) return;
        if (ack?.success) {
          setIsSocketConnected(true);
          if (Array.isArray(ack.collaborators)) {
            setCollaborators(ack.collaborators);
          }
        }
      });
    };

    if (socket.connected) {
      joinWhiteboardRoom();
    }

    const handleConnect = () => {
      if (!active) return;
      setIsSocketConnected(true);
      joinWhiteboardRoom();
      loadBoard();
    };

    const handleDisconnect = () => {
      if (!active) return;
      setIsSocketConnected(false);
    };

    const handleUserJoined = (newCollaborator) => {
      if (!active || !newCollaborator) return;
      setCollaborators((prev) => {
        if (prev.some((c) => c.socketId === newCollaborator.socketId || c.userId === newCollaborator.userId)) {
          return prev.map((c) => (c.userId === newCollaborator.userId ? newCollaborator : c));
        }
        return [...prev, newCollaborator];
      });
    };

    const handleUserLeft = ({ socketId, userId }) => {
      if (!active) return;
      setCollaborators((prev) => prev.filter((c) => c.socketId !== socketId && c.userId !== userId));
      setRemoteCursors((prev) => {
        const next = { ...prev };
        delete next[socketId];
        return next;
      });
      setRemoteLiveElements((prev) => {
        const next = { ...prev };
        delete next[socketId];
        return next;
      });
    };

    const handleCursor = (cursorData) => {
      if (!active || !cursorData || cursorData.socketId === socket.id) return;
      setRemoteCursors((prev) => ({
        ...prev,
        [cursorData.socketId]: {
          ...cursorData,
          lastSeen: Date.now(),
        },
      }));
    };

    const handleDrawLive = ({ socketId, element }) => {
      if (!active || socketId === socket.id) return;
      setRemoteLiveElements((prev) => ({
        ...prev,
        [socketId]: element,
      }));
    };

    const handleElementUpdate = (data) => {
      if (!active || data.socketId === socket.id) return;
      if (data.socketId) {
        setRemoteLiveElements((prev) => {
          const next = { ...prev };
          delete next[data.socketId];
          return next;
        });
      }

      if (data.action === 'add' && data.element) {
        setElements((prev) => {
          if (prev.some((el) => el.id === data.element.id)) {
            return prev.map((el) => (el.id === data.element.id ? data.element : el));
          }
          return [...prev, data.element];
        });
      } else if (data.action === 'delete' && Array.isArray(data.elements)) {
        setElements(data.elements);
      } else if (Array.isArray(data.elements)) {
        setElements(data.elements);
      }

      if (data.version) {
        setWhiteboard((prev) => (prev ? { ...prev, version: data.version } : prev));
      }
    };

    const handleClear = (data) => {
      if (!active || data.socketId === socket.id) return;
      setElements([]);
      setRemoteLiveElements({});
      setSaveStatus('saved');
    };

    const handleStateSynced = ({ whiteboard: syncedBoard }) => {
      if (!active || !syncedBoard) return;
      setWhiteboard(syncedBoard);
      if (syncedBoard.state?.elements) {
        setElements(syncedBoard.state.elements);
      }
      setSaveStatus('saved');
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('whiteboard:user-joined', handleUserJoined);
    socket.on('whiteboard:user-left', handleUserLeft);
    socket.on('whiteboard:cursor', handleCursor);
    socket.on('whiteboard:draw-live', handleDrawLive);
    socket.on('whiteboard:element-update', handleElementUpdate);
    socket.on('whiteboard:clear', handleClear);
    socket.on('whiteboard:synced', handleStateSynced);

    return () => {
      active = false;
      socket.emit('whiteboard:leave', { workspaceId });
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('whiteboard:user-joined', handleUserJoined);
      socket.off('whiteboard:user-left', handleUserLeft);
      socket.off('whiteboard:cursor', handleCursor);
      socket.off('whiteboard:draw-live', handleDrawLive);
      socket.off('whiteboard:element-update', handleElementUpdate);
      socket.off('whiteboard:clear', handleClear);
      socket.off('whiteboard:synced', handleStateSynced);
    };
  }, [socket, workspaceId, whiteboard?._id, loadBoard]);

  // Persist save helper
  const saveState = useCallback(
    async (newElements, customVersion) => {
      if (!whiteboard?._id) return;
      setSaveStatus('saving');
      setSaveErrorMessage('');
      try {
        const ver = customVersion !== undefined ? customVersion : whiteboard.version;
        const updated = await saveWorkspaceWhiteboardState(
          workspaceId,
          whiteboard._id,
          { elements: newElements, appState: { zoom, pan } },
          ver,
        );
        setWhiteboard(updated);
        setSaveStatus('saved');
        if (socket && isSocketConnected && updated?.version) {
          socket.emit('whiteboard:element-update', {
            workspaceId,
            whiteboardId: whiteboard._id,
            version: updated.version,
            action: 'sync',
          });
        }
      } catch (err) {
        if (err.status === 409 || err.code === 'CONFLICT') {
          setSaveStatus('conflict');
          setSaveErrorMessage(
            'The whiteboard was modified in another session. Please reload to see the latest version.',
          );
        } else {
          setSaveStatus('error');
          setSaveErrorMessage(err.message || 'Failed to save changes. Click Save to retry.');
        }
      }
    },
    [whiteboard, workspaceId, zoom, pan, socket, isSocketConnected],
  );

  // Schedule auto-save when elements change
  const triggerElementChange = useCallback(
    (newElements) => {
      setUndoStack((prev) => [...prev, elements]);
      setRedoStack([]);
      setElements(newElements);
      setSaveStatus('unsaved');

      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
      }
      autoSaveTimerRef.current = setTimeout(() => {
        saveState(newElements);
      }, 1500);
    },
    [elements, saveState],
  );

  // Undo / Redo actions
  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prevElements = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, prev.length - 1));
    setRedoStack((prev) => [...prev, elements]);
    setElements(prevElements);
    setSaveStatus('unsaved');
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      saveState(prevElements);
    }, 1500);
  }, [undoStack, elements, saveState]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const nextElements = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, prev.length - 1));
    setUndoStack((prev) => [...prev, elements]);
    setElements(nextElements);
    setSaveStatus('unsaved');
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      saveState(nextElements);
    }, 1500);
  }, [redoStack, elements, saveState]);

  // Keyboard shortcuts
  useEffect(() => {
    function handleKeyDown(e) {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleUndo, handleRedo]);

  // Canvas size and rendering
  const renderCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const width = canvas.width / dpr;
    const height = canvas.height / dpr;

    ctx.save();
    ctx.clearRect(0, 0, width, height);

    // Apply zoom & pan transformations
    ctx.translate(pan.x, pan.y);
    ctx.scale(zoom, zoom);

    // Helper to render an element
    function renderElement(el) {
      ctx.save();
      ctx.strokeStyle = el.color || '#1e293b';
      ctx.fillStyle = el.color || '#1e293b';
      ctx.lineWidth = el.strokeWidth || 2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (el.type === 'pen' && el.points && el.points.length > 0) {
        ctx.beginPath();
        ctx.moveTo(el.points[0].x, el.points[0].y);
        for (let i = 1; i < el.points.length; i += 1) {
          ctx.lineTo(el.points[i].x, el.points[i].y);
        }
        ctx.stroke();
      } else if (el.type === 'line') {
        ctx.beginPath();
        ctx.moveTo(el.x1, el.y1);
        ctx.lineTo(el.x2, el.y2);
        ctx.stroke();
      } else if (el.type === 'arrow') {
        ctx.beginPath();
        ctx.moveTo(el.x1, el.y1);
        ctx.lineTo(el.x2, el.y2);
        ctx.stroke();
        drawArrowHead(ctx, el.x1, el.x1 !== undefined ? el.y1 : 0, el.x2, el.y2, (el.strokeWidth || 2) * 3 + 6);
      } else if (el.type === 'rectangle') {
        ctx.beginPath();
        ctx.strokeRect(el.x, el.y, el.width, el.height);
      } else if (el.type === 'circle') {
        const rx = el.width < 0 ? el.x + el.width : el.x;
        const ry = el.height < 0 ? el.y + el.height : el.y;
        const rw = Math.abs(el.width);
        const rh = Math.abs(el.height);
        const cx = rx + rw / 2;
        const cy = ry + rh / 2;
        ctx.beginPath();
        ctx.ellipse(cx, cy, rw / 2, rh / 2, 0, 0, 2 * Math.PI);
        ctx.stroke();
      } else if (el.type === 'text') {
        const fSize = el.fontSize || 18;
        ctx.font = `${fSize}px system-ui, -apple-system, sans-serif`;
        ctx.fillText(el.text || '', el.x, el.y);
      }
      ctx.restore();
    }

    // Draw all confirmed elements
    elements.forEach(renderElement);

    // Draw peer live in-progress drawing strokes
    Object.values(remoteLiveElements).forEach((liveEl) => {
      if (liveEl) renderElement(liveEl);
    });

    // Draw live element during drawing interaction
    if (currentElement) {
      renderElement(currentElement);
    }

    // Draw remote collaborator cursors
    Object.values(remoteCursors).forEach((cursor) => {
      if (!cursor || typeof cursor.x !== 'number' || typeof cursor.y !== 'number') return;
      ctx.save();
      ctx.translate(cursor.x, cursor.y);
      const cursorColor = cursor.color || '#2563eb';

      // Cursor pointer shape
      ctx.fillStyle = cursorColor;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5 / zoom;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, 15 / zoom);
      ctx.lineTo(4 / zoom, 12 / zoom);
      ctx.lineTo(7.5 / zoom, 18 / zoom);
      ctx.lineTo(10.5 / zoom, 17 / zoom);
      ctx.lineTo(7 / zoom, 11 / zoom);
      ctx.lineTo(12 / zoom, 11 / zoom);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // User name label pill
      const label = cursor.name || 'Collaborator';
      const fSize = Math.max(10 / zoom, 9);
      ctx.font = `600 ${fSize}px system-ui, -apple-system, sans-serif`;
      const metrics = ctx.measureText(label);
      const padX = 5 / zoom;
      const padY = 2.5 / zoom;
      const pillW = metrics.width + padX * 2;
      const pillH = fSize + padY * 2;
      const pillX = 12 / zoom;
      const pillY = 12 / zoom;

      ctx.fillStyle = cursorColor;
      ctx.beginPath();
      ctx.rect(pillX, pillY, pillW, pillH);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, pillX + padX, pillY + pillH / 2);
      ctx.restore();
    });

    ctx.restore();
  }, [elements, currentElement, remoteLiveElements, remoteCursors, zoom, pan]);

  // Resize canvas when container size changes
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return undefined;

    function handleResize() {
      const rect = container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(rect.width, 300) * dpr;
      canvas.height = Math.max(rect.height, 400) * dpr;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.scale(dpr, dpr);
      }
      renderCanvas();
    }

    handleResize();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    return () => resizeObserver.disconnect();
  }, [renderCanvas]);

  useEffect(() => {
    renderCanvas();
  }, [renderCanvas]);

  // Pointer coordinate transformation
  function getCanvasCoords(e) {
    const canvas = canvasRef.current;
    if (!canvas) return { worldX: 0, worldY: 0, clientX: 0, clientY: 0 };
    const rect = canvas.getBoundingClientRect();
    const clientX = e.clientX - rect.left;
    const clientY = e.clientY - rect.top;
    const worldX = (clientX - pan.x) / zoom;
    const worldY = (clientY - pan.y) / zoom;
    return { worldX, worldY, clientX, clientY };
  }

  // Pointer event handlers
  function handlePointerDown(e) {
    if (e.button === 1 || tool === 'pan' || e.spaceKey) {
      // Middle click or pan tool
      isPanningRef.current = true;
      lastPanPointRef.current = { x: e.clientX, y: e.clientY };
      return;
    }

    if (e.button !== 0) return; // Only primary button

    const { worldX, worldY, clientX, clientY } = getCanvasCoords(e);
    startPointRef.current = { x: worldX, y: worldY };

    if (tool === 'eraser') {
      const remaining = elements.filter((el) => !hitTestElement(el, worldX, worldY));
      if (remaining.length !== elements.length) {
        triggerElementChange(remaining);
      }
      setIsDrawing(true);
      return;
    }

    if (tool === 'text') {
      setTextInput({
        x: worldX,
        y: worldY,
        screenX: clientX,
        screenY: clientY,
        value: '',
      });
      setTimeout(() => textInputRef.current?.focus(), 50);
      return;
    }

    setIsDrawing(true);

    if (tool === 'pen') {
      setCurrentElement({
        id: generateId(),
        type: 'pen',
        color,
        strokeWidth,
        points: [{ x: worldX, y: worldY }],
      });
    } else if (tool === 'line') {
      setCurrentElement({
        id: generateId(),
        type: 'line',
        color,
        strokeWidth,
        x1: worldX,
        y1: worldY,
        x2: worldX,
        y2: worldY,
      });
    } else if (tool === 'arrow') {
      setCurrentElement({
        id: generateId(),
        type: 'arrow',
        color,
        strokeWidth,
        x1: worldX,
        y1: worldY,
        x2: worldX,
        y2: worldY,
      });
    } else if (tool === 'rectangle') {
      setCurrentElement({
        id: generateId(),
        type: 'rectangle',
        color,
        strokeWidth,
        x: worldX,
        y: worldY,
        width: 0,
        height: 0,
      });
    } else if (tool === 'circle') {
      setCurrentElement({
        id: generateId(),
        type: 'circle',
        color,
        strokeWidth,
        x: worldX,
        y: worldY,
        width: 0,
        height: 0,
      });
    }
  }

  function handlePointerMove(e) {
    const { worldX, worldY } = getCanvasCoords(e);

    // Live cursor broadcast to room peers (throttled ~35ms)
    const now = Date.now();
    if (socket && isSocketConnected && now - lastCursorEmitRef.current > 35) {
      lastCursorEmitRef.current = now;
      socket.emit('whiteboard:cursor', {
        workspaceId,
        x: Math.round(worldX),
        y: Math.round(worldY),
      });
    }

    if (isPanningRef.current) {
      const dx = e.clientX - lastPanPointRef.current.x;
      const dy = e.clientY - lastPanPointRef.current.y;
      lastPanPointRef.current = { x: e.clientX, y: e.clientY };
      setPan((prev) => ({ x: prev.x + dx, y: prev.y + dy }));
      return;
    }

    if (!isDrawing) return;

    if (tool === 'eraser') {
      const remaining = elements.filter((el) => !hitTestElement(el, worldX, worldY));
      if (remaining.length !== elements.length) {
        triggerElementChange(remaining);
        if (socket && isSocketConnected) {
          socket.emit('whiteboard:element-update', {
            workspaceId,
            whiteboardId: whiteboard?._id,
            elements: remaining,
            action: 'delete',
          });
        }
      }
      return;
    }

    if (!currentElement) return;

    let updatedEl = currentElement;
    if (tool === 'pen') {
      updatedEl = {
        ...currentElement,
        points: [...(currentElement.points || []), { x: worldX, y: worldY }],
      };
      setCurrentElement(updatedEl);
    } else if (tool === 'line' || tool === 'arrow') {
      updatedEl = {
        ...currentElement,
        x2: worldX,
        y2: worldY,
      };
      setCurrentElement(updatedEl);
    } else if (tool === 'rectangle' || tool === 'circle') {
      const startX = startPointRef.current.x;
      const startY = startPointRef.current.y;
      updatedEl = {
        ...currentElement,
        x: startX,
        y: startY,
        width: worldX - startX,
        height: worldY - startY,
      };
      setCurrentElement(updatedEl);
    }

    // Broadcast live stroke preview (throttled ~40ms)
    if (socket && isSocketConnected && now - lastDrawLiveEmitRef.current > 40) {
      lastDrawLiveEmitRef.current = now;
      socket.emit('whiteboard:draw-live', {
        workspaceId,
        element: updatedEl,
      });
    }
  }

  function handlePointerUp() {
    if (isPanningRef.current) {
      isPanningRef.current = false;
      return;
    }

    if (!isDrawing) return;
    setIsDrawing(false);

    if (currentElement) {
      // Validate element has meaningful size / points
      let isValid = true;
      if (currentElement.type === 'pen' && (!currentElement.points || currentElement.points.length < 2)) {
        isValid = false;
      } else if (
        (currentElement.type === 'line' || currentElement.type === 'arrow')
        && currentElement.x1 === currentElement.x2
        && currentElement.y1 === currentElement.y2
      ) {
        isValid = false;
      } else if (
        (currentElement.type === 'rectangle' || currentElement.type === 'circle')
        && Math.abs(currentElement.width) < 2
        && Math.abs(currentElement.height) < 2
      ) {
        isValid = false;
      }

      if (isValid) {
        const nextElements = [...elements, currentElement];
        triggerElementChange(nextElements);
        if (socket && isSocketConnected) {
          socket.emit('whiteboard:element-update', {
            workspaceId,
            whiteboardId: whiteboard?._id,
            element: currentElement,
            elements: nextElements,
            action: 'add',
          });
        }
      }
      setCurrentElement(null);
    }
  }

  // Text insertion finish
  function handleTextSubmit() {
    if (!textInput || !textInput.value.trim()) {
      setTextInput(null);
      return;
    }
    const newTextEl = {
      id: generateId(),
      type: 'text',
      color,
      strokeWidth,
      fontSize: strokeWidth * 4 + 14,
      x: textInput.x,
      y: textInput.y,
      text: textInput.value.trim(),
    };
    const nextElements = [...elements, newTextEl];
    triggerElementChange(nextElements);
    if (socket && isSocketConnected) {
      socket.emit('whiteboard:element-update', {
        workspaceId,
        whiteboardId: whiteboard?._id,
        element: newTextEl,
        elements: nextElements,
        action: 'add',
      });
    }
    setTextInput(null);
  }

  // Clear board action
  async function handleConfirmClear() {
    if (!whiteboard?._id) return;
    setIsClearing(true);
    try {
      const updated = await clearWorkspaceWhiteboard(workspaceId, whiteboard._id);
      setWhiteboard(updated);
      setElements([]);
      setUndoStack([]);
      setRedoStack([]);
      setSaveStatus('saved');
      setShowClearConfirm(false);
      if (socket && isSocketConnected) {
        socket.emit('whiteboard:clear', {
          workspaceId,
          whiteboardId: whiteboard._id,
        });
      }
    } catch (err) {
      setSaveStatus('error');
      setSaveErrorMessage(err.message || 'Failed to clear whiteboard.');
    } finally {
      setIsClearing(false);
    }
  }

  // Explicit save action
  function handleManualSave() {
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    saveState(elements);
  }

  // Zoom controls
  function handleZoomIn() {
    setZoom((z) => Math.min(3, Math.round((z + 0.2) * 10) / 10));
  }
  function handleZoomOut() {
    setZoom((z) => Math.max(0.4, Math.round((z - 0.2) * 10) / 10));
  }
  function handleResetZoom() {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }

  if (isLoading) {
    return (
      <div className="workspace-whiteboard-loading" data-testid="whiteboard-loading" role="status">
        <p className="workspace-message">Loading whiteboard…</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="workspace-whiteboard-error" data-testid="whiteboard-error" role="alert">
        <p className="workspace-message workspace-message--error">{loadError}</p>
        <button className="workspace-action" type="button" onClick={loadBoard}>
          Retry loading
        </button>
      </div>
    );
  }

  return (
    <div className="workspace-whiteboard" data-testid="workspace-whiteboard">
      {/* Header and Toolbar */}
      <div className="whiteboard-header">
        <div className="whiteboard-title-meta">
          <h2>{whiteboard?.title || 'Whiteboard'}</h2>
          <span className="whiteboard-version">v{whiteboard?.version || 1}</span>
        </div>

        {/* Realtime collaboration presence bar */}
        <div className="whiteboard-collab-group" data-testid="whiteboard-collaborators-bar">
          <div
            className="whiteboard-collab-status"
            title={isSocketConnected ? 'Realtime collaboration active' : 'Connecting to collaboration server...'}
          >
            <span
              className={`whiteboard-collab-dot ${isSocketConnected ? 'whiteboard-collab-dot--active' : 'whiteboard-collab-dot--connecting'}`}
              data-testid="whiteboard-socket-status"
            />
            <span className="whiteboard-collab-status-text">
              {isSocketConnected ? 'Live' : 'Connecting…'}
            </span>
          </div>

          <div className="whiteboard-collab-avatars" data-testid="whiteboard-collaborators-list">
            {collaborators.map((c) => (
              <div
                key={c.socketId || c.userId}
                className="whiteboard-collab-avatar"
                style={{ backgroundColor: c.color || '#2563eb' }}
                title={`${c.name || 'Collaborator'} (${c.email || 'Online'})`}
                data-testid={`collaborator-avatar-${c.userId}`}
              >
                {getInitials(c.name)}
              </div>
            ))}
          </div>
        </div>

        <div className="whiteboard-status-group">
          {saveStatus === 'saving' && (
            <span className="whiteboard-status whiteboard-status--saving" data-testid="whiteboard-save-status">
              Saving…
            </span>
          )}
          {saveStatus === 'saved' && (
            <span className="whiteboard-status whiteboard-status--saved" data-testid="whiteboard-save-status">
              Saved
            </span>
          )}
          {saveStatus === 'unsaved' && (
            <span className="whiteboard-status whiteboard-status--unsaved" data-testid="whiteboard-save-status">
              Unsaved changes
            </span>
          )}
          {saveStatus === 'error' && (
            <span className="whiteboard-status whiteboard-status--error" data-testid="whiteboard-save-status" title={saveErrorMessage}>
              Save failed
            </span>
          )}
          {saveStatus === 'conflict' && (
            <span className="whiteboard-status whiteboard-status--conflict" data-testid="whiteboard-save-status">
              Conflict detected
            </span>
          )}

          <button
            type="button"
            className="whiteboard-btn whiteboard-btn--save"
            data-testid="whiteboard-save-btn"
            onClick={handleManualSave}
            disabled={saveStatus === 'saving'}
            title="Save board state now"
          >
            Save
          </button>
        </div>
      </div>

      {saveErrorMessage && (
        <div className="whiteboard-alert-bar" role="alert">
          <span>{saveErrorMessage}</span>
          {saveStatus === 'conflict' ? (
            <button type="button" className="whiteboard-btn-sm" onClick={loadBoard}>
              Reload latest
            </button>
          ) : (
            <button type="button" className="whiteboard-btn-sm" onClick={handleManualSave}>
              Retry save
            </button>
          )}
        </div>
      )}

      {/* Main Toolbar */}
      <div className="whiteboard-toolbar" data-testid="whiteboard-toolbar" role="toolbar" aria-label="Whiteboard tools">
        <div className="whiteboard-tool-section">
          <button
            type="button"
            className={`whiteboard-tool-btn${tool === 'pen' ? ' active' : ''}`}
            onClick={() => setTool('pen')}
            title="Pen (Freehand drawing)"
            aria-label="Pen tool"
            aria-pressed={tool === 'pen'}
          >
            Pen
          </button>
          <button
            type="button"
            className={`whiteboard-tool-btn${tool === 'eraser' ? ' active' : ''}`}
            onClick={() => setTool('eraser')}
            title="Eraser (Click or drag over elements)"
            aria-label="Eraser tool"
            aria-pressed={tool === 'eraser'}
          >
            Eraser
          </button>
          <button
            type="button"
            className={`whiteboard-tool-btn${tool === 'line' ? ' active' : ''}`}
            onClick={() => setTool('line')}
            title="Line"
            aria-label="Line tool"
            aria-pressed={tool === 'line'}
          >
            Line
          </button>
          <button
            type="button"
            className={`whiteboard-tool-btn${tool === 'arrow' ? ' active' : ''}`}
            onClick={() => setTool('arrow')}
            title="Arrow"
            aria-label="Arrow tool"
            aria-pressed={tool === 'arrow'}
          >
            Arrow
          </button>
          <button
            type="button"
            className={`whiteboard-tool-btn${tool === 'rectangle' ? ' active' : ''}`}
            onClick={() => setTool('rectangle')}
            title="Rectangle"
            aria-label="Rectangle tool"
            aria-pressed={tool === 'rectangle'}
          >
            Rectangle
          </button>
          <button
            type="button"
            className={`whiteboard-tool-btn${tool === 'circle' ? ' active' : ''}`}
            onClick={() => setTool('circle')}
            title="Circle / Ellipse"
            aria-label="Circle tool"
            aria-pressed={tool === 'circle'}
          >
            Circle
          </button>
          <button
            type="button"
            className={`whiteboard-tool-btn${tool === 'text' ? ' active' : ''}`}
            onClick={() => setTool('text')}
            title="Text insertion"
            aria-label="Text tool"
            aria-pressed={tool === 'text'}
          >
            Text
          </button>
          <button
            type="button"
            className={`whiteboard-tool-btn${tool === 'pan' ? ' active' : ''}`}
            onClick={() => setTool('pan')}
            title="Pan / Move canvas"
            aria-label="Pan tool"
            aria-pressed={tool === 'pan'}
          >
            Pan
          </button>
        </div>

        <div className="whiteboard-divider" aria-hidden="true" />

        {/* Color Palette */}
        <div className="whiteboard-tool-section whiteboard-color-picker" aria-label="Color selector">
          {COLOR_PALETTE.map((c) => (
            <button
              key={c.value}
              type="button"
              className={`whiteboard-color-swatch${color === c.value ? ' active' : ''}`}
              style={{ backgroundColor: c.value }}
              onClick={() => setColor(c.value)}
              title={c.label}
              aria-label={`Select ${c.label} color`}
            />
          ))}
        </div>

        <div className="whiteboard-divider" aria-hidden="true" />

        {/* Stroke Widths */}
        <div className="whiteboard-tool-section whiteboard-stroke-picker" aria-label="Stroke width selector">
          {STROKE_WIDTHS.map((s) => (
            <button
              key={s.value}
              type="button"
              className={`whiteboard-stroke-btn${strokeWidth === s.value ? ' active' : ''}`}
              onClick={() => setStrokeWidth(s.value)}
              title={`${s.label} (${s.value}px)`}
              aria-label={`${s.label} stroke width`}
            >
              <span
                className="whiteboard-stroke-preview"
                style={{ height: `${Math.min(s.value, 8)}px`, backgroundColor: color }}
              />
            </button>
          ))}
        </div>

        <div className="whiteboard-divider" aria-hidden="true" />

        {/* History & Clear */}
        <div className="whiteboard-tool-section">
          <button
            type="button"
            className="whiteboard-tool-btn"
            data-testid="whiteboard-undo-btn"
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
          >
            Undo
          </button>
          <button
            type="button"
            className="whiteboard-tool-btn"
            data-testid="whiteboard-redo-btn"
            onClick={handleRedo}
            disabled={redoStack.length === 0}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
          >
            Redo
          </button>
          <button
            type="button"
            className="whiteboard-tool-btn whiteboard-tool-btn--danger"
            data-testid="whiteboard-clear-btn"
            onClick={() => setShowClearConfirm(true)}
            title="Clear entire whiteboard"
            aria-label="Clear whiteboard"
          >
            Clear
          </button>
        </div>

        <div className="whiteboard-divider" aria-hidden="true" />

        {/* Zoom Controls */}
        <div className="whiteboard-tool-section whiteboard-zoom-controls">
          <button
            type="button"
            className="whiteboard-tool-btn-sm"
            onClick={handleZoomOut}
            title="Zoom out"
            aria-label="Zoom out"
          >
            −
          </button>
          <button
            type="button"
            className="whiteboard-tool-btn-sm whiteboard-zoom-label"
            onClick={handleResetZoom}
            title="Reset zoom to 100%"
            aria-label="Reset zoom"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            className="whiteboard-tool-btn-sm"
            onClick={handleZoomIn}
            title="Zoom in"
            aria-label="Zoom in"
          >
            +
          </button>
        </div>
      </div>

      {/* Canvas Area */}
      <div
        className={`whiteboard-canvas-container tool-${tool}`}
        ref={containerRef}
        style={{ cursor: tool === 'eraser' ? 'crosshair' : tool === 'pan' ? 'grab' : 'crosshair' }}
      >
        <canvas
          ref={canvasRef}
          data-testid="whiteboard-canvas"
          className="whiteboard-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        />

        {/* Inline text editor */}
        {textInput && (
          <div
            className="whiteboard-text-input-wrapper"
            style={{
              position: 'absolute',
              left: `${textInput.screenX}px`,
              top: `${textInput.screenY}px`,
              zIndex: 10,
            }}
          >
            <input
              ref={textInputRef}
              type="text"
              className="whiteboard-text-input"
              value={textInput.value}
              onChange={(e) => setTextInput((prev) => ({ ...prev, value: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleTextSubmit();
                if (e.key === 'Escape') setTextInput(null);
              }}
              onBlur={handleTextSubmit}
              placeholder="Type text and press Enter"
              style={{
                color,
                fontSize: `${strokeWidth * 4 + 14}px`,
              }}
            />
          </div>
        )}
      </div>

      {/* Clear Confirmation Modal */}
      {showClearConfirm && (
        <div className="whiteboard-modal-overlay" role="dialog" aria-modal="true" aria-labelledby="clear-modal-title">
          <div className="whiteboard-modal" data-testid="whiteboard-clear-confirm">
            <h3 id="clear-modal-title">Clear whiteboard?</h3>
            <p>
              Are you sure you want to clear the entire whiteboard? All drawings and shapes will be removed.
            </p>
            <div className="whiteboard-modal__actions">
              <button
                type="button"
                className="workspace-btn-cancel-sm"
                onClick={() => setShowClearConfirm(false)}
                disabled={isClearing}
              >
                Cancel
              </button>
              <button
                type="button"
                className="workspace-btn-danger-sm"
                data-testid="whiteboard-confirm-clear"
                onClick={handleConfirmClear}
                disabled={isClearing}
              >
                {isClearing ? 'Clearing…' : 'Yes, clear board'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

