<script lang="ts">
  import "../app.css";
  import Sidebar from '$lib/components/Sidebar.svelte';
  import Explorer from '$lib/components/Explorer.svelte';
  import CodeEditor from '$lib/components/CodeEditor.svelte';
  import Terminal from '$lib/components/Terminal.svelte';
  import OutputPanel from '$lib/components/OutputPanel.svelte';
  import { onMount, onDestroy } from 'svelte';
  import { io, type Socket } from 'socket.io-client';
  import { browser } from '$app/environment';
  import { PanelLeft, Terminal as TerminalIcon, FileOutput, Menu, X } from '@lucide/svelte';

  // Import icons from assets (only requested ones + default)
  import jsIcon from '$lib/assets/icons/js.png';
  import tsIcon from '$lib/assets/icons/ts.png';
  import pyIcon from '$lib/assets/icons/python.png';
  import cppIcon from '$lib/assets/icons/cpp.png';
  import defaultIcon from '$lib/assets/icons/default.png';

  interface Props {
    children?: any;
  }

  let { children }: Props = $props();

  // State variables with explicit types
  let currentFile: string = $state('main.js');
  let currentContent: string = $state('');
  let isFileLoaded: boolean = $state(false);
  let editorKey: number = $state(0);
  let isSocketReady: boolean = $state(false);
  let connectionError: string = $state('');

  // Layout control states
  let isFileTreeVisible: boolean = $state(true);
  let isTerminalVisible: boolean = $state(true);
  let isOutputPanelVisible: boolean = $state(true);
  let isMobileMenuOpen: boolean = $state(false);

  // New: Track mobile state for dynamic heights
  let isMobile: boolean = $state(false);

  let fsSocket: Socket | null = null;
  let terminalSocket: Socket | null = null;
  let compileSocket: Socket | null = null;
  let cleanup: (() => void) | null = null;

  // Event interfaces
  interface FileSelectedEvent {
    path: string;
    content?: string;
  }

  interface SocketFileResponse {
    rel: string;
    content: string;
  }

  interface SocketErrorResponse {
    message: string;
  }

  interface SocketSuccessResponse {
    rel: string;
    success: boolean;
  }

  // Panel toggle functions
  function toggleFileTree(): void {
    isFileTreeVisible = !isFileTreeVisible;
  }

  function toggleTerminal(): void {
    isTerminalVisible = !isTerminalVisible;
  }

  function toggleOutputPanel(): void {
    isOutputPanelVisible = !isOutputPanelVisible;
  }

  function toggleMobileMenu(): void {
    isMobileMenuOpen = !isMobileMenuOpen;
  }

  function getFileName(path: string): string {
    return path.split('/').pop() || path;
  }

  function getFileExtension(filename: string): string {
    return filename.split('.').pop()?.toLowerCase() || '';
  }

  // Updated: Use imported PNG icons (only js, ts, py, cpp + default)
  function getFileIcon(filename: string): string {
    const ext = getFileExtension(filename);

    const iconMap: Record<string, string> = {
      'js': jsIcon,
      'ts': tsIcon,
      'py': pyIcon,
      'cpp': cppIcon,
      'jsx': jsIcon,
      'tsx': tsIcon,
      'pyw': pyIcon,
      'cxx': cppIcon,
      'cc': cppIcon,
      'default': defaultIcon
    };

    return iconMap[ext] || defaultIcon;
  }

  function forceLoadFile(filePath: string): void {
    if (fsSocket?.connected) {
      fsSocket.emit('readFile', filePath);
    } else {
      setTimeout(() => forceLoadFile(filePath), 500);
    }
  }

  function retryConnection(): void {
    connectionError = '';

    try {
      if (fsSocket && !fsSocket.connected) {
        fsSocket.connect();
      }
      if (terminalSocket && !terminalSocket.connected) {
        terminalSocket.connect();
      }
      if (compileSocket && !compileSocket.connected) {
        compileSocket.connect();
      }
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      connectionError = `Retry failed: ${errorMessage}`;
    }
  }

  function getStatusText(): string {
    if (!isSocketReady) return 'Disconnected';
    if (!isFileLoaded) return 'Loading...';
    return 'Ready';
  }

  function getStatusClass(): string {
    if (!isSocketReady) return 'bg-red-500';
    if (!isFileLoaded) return 'bg-yellow-500';
    return 'bg-green-500';
  }

  function saveCurrentFile(): void {
    if (currentFile && currentContent !== undefined && fsSocket?.connected) {
      fsSocket.emit('writeFile', {
        rel: currentFile,
        content: currentContent
      });
    }
  }

  $effect(() => {
    if (browser) {
      console.log('🔄 Layout state update:', {
        currentFile,
        contentLength: currentContent.length,
        isSocketReady,
        isFileLoaded
      });
    }
  });

  // Derived value for icon path (explicitly typed as string)
  let fileIcon: string = $state(getFileIcon(currentFile));
  $effect(() => {
    fileIcon = getFileIcon(currentFile);
  });

  // New: Derived editor height for mobile
  let editorHeight: string = $derived(
    isMobile && isOutputPanelVisible ? 'calc(50% - 2rem)' : '100%'
  );

  onMount(() => {
    if (!browser) return;

    // Set up media query listener for mobile
    const mediaQuery = window.matchMedia('(max-width: 768px)');
    isMobile = mediaQuery.matches;

    const handleMediaChange = (e: MediaQueryListEvent) => {
      isMobile = e.matches;
    };
    mediaQuery.addEventListener('change', handleMediaChange);

    try {
      // Create sockets
      fsSocket = io('http://localhost:3001/fs', {
        transports: ['websocket', 'polling'],
        timeout: 20000,
        autoConnect: true,
        reconnection: true,
        reconnectionAttempts: 5,
        reconnectionDelay: 1000
      });

      terminalSocket = io('http://localhost:3001/term', {
        transports: ['websocket', 'polling'],
        timeout: 20000,
        autoConnect: true,
        reconnection: true
      });

      compileSocket = io('http://localhost:3001/compile', {
        transports: ['websocket', 'polling'],
        timeout: 20000,
        autoConnect: true,
        reconnection: true
      });

      // FS Socket Events
      if (fsSocket) {
        fsSocket.on('connect', () => {
          isSocketReady = true;
          connectionError = '';
          if (!currentContent) {
            forceLoadFile(currentFile);
          }
        });

        fsSocket.on('disconnect', () => {
          isSocketReady = false;
          isFileLoaded = false;
        });

        fsSocket.on('connect_error', (error: any) => {
          isSocketReady = false;
          const errorMessage = error instanceof Error ? error.message : String(error);
          connectionError = `Connection failed: ${errorMessage}`;
        });

        fsSocket.on('file', (response: SocketFileResponse) => {
          currentFile = response.rel;
          currentContent = response.content;
          isFileLoaded = true;
          editorKey = Date.now();
        });

        fsSocket.on('error', (response: SocketErrorResponse) => {
          connectionError = `File error: ${response.message}`;
        });

        fsSocket.on('fileCreated', (response: SocketSuccessResponse) => {
          if (response.success) {
            setTimeout(() => forceLoadFile(response.rel), 300);
          }
        });
      }

      // File selection handler
      const handleFileSelected = (event: Event): void => {
        const customEvent = event as CustomEvent<FileSelectedEvent>;
        const { path, content } = customEvent.detail;

        if (content !== undefined) {
          currentFile = path;
          currentContent = content;
          isFileLoaded = true;
          editorKey = Date.now();
        } else {
          currentFile = path;
          isFileLoaded = false;
          forceLoadFile(path);
        }
      };

      window.addEventListener('file-selected', handleFileSelected);

      cleanup = (): void => {
        try {
          mediaQuery.removeEventListener('change', handleMediaChange);
          window.removeEventListener('file-selected', handleFileSelected);

          fsSocket?.disconnect();
          terminalSocket?.disconnect();
          compileSocket?.disconnect();

          fsSocket = null;
          terminalSocket = null;
          compileSocket = null;
        } catch (error: unknown) {
          console.error('Cleanup error:', error);
        }
      };

    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown initialization error';
      connectionError = `Initialization error: ${errorMessage}`;
    }
  });

  onDestroy(() => {
    if (cleanup) {
      cleanup();
    }
  });
</script>

<svelte:head>
  <title>Multi-Terminal IDE</title>
</svelte:head>

<!-- 100% Responsive IDE Layout with Full-Page Editor Adjustments -->
<div class="ide-layout flex flex-col h-screen bg-gray-950 text-gray-100 overflow-hidden">

  <!-- Top Control Bar with Panel Toggle Buttons -->
  <div class="control-bar flex items-center justify-between px-3 py-2 bg-gray-900 border-b border-gray-800 flex-shrink-0">
    <div class="flex items-center space-x-2">
      <!-- Logo/Title -->
      <h1 class="text-lg font-bold text-white hidden sm:block">Multi-Terminal IDE</h1>
      <h1 class="text-lg font-bold text-white sm:hidden">IDE</h1>
    </div>

    <!-- Panel Toggle Buttons -->
    <div class="flex items-center space-x-2">
      <!-- Desktop Toggle Buttons -->
      <div class="hidden md:flex items-center space-x-2">
        <button
          class="toggle-btn flex items-center space-x-1 px-3 py-1.5 text-sm text-gray-300 hover:text-white hover:bg-gray-800 rounded transition-colors"
          class:bg-gray-800={isFileTreeVisible}
          class:text-white={isFileTreeVisible}
          on:click={toggleFileTree}
          title="Toggle File Tree"
        >
          <PanelLeft size={16} />
          <span class="hidden lg:inline">Files</span>
        </button>

        <button
          class="toggle-btn flex items-center space-x-1 px-3 py-1.5 text-sm text-gray-300 hover:text-white hover:bg-gray-800 rounded transition-colors"
          class:bg-gray-800={isOutputPanelVisible}
          class:text-white={isOutputPanelVisible}
          on:click={toggleOutputPanel}
          title="Toggle Output Panel"
        >
          <FileOutput size={16} />
          <span class="hidden lg:inline">Output</span>
        </button>

        <button
          class="toggle-btn flex items-center space-x-1 px-3 py-1.5 text-sm text-gray-300 hover:text-white hover:bg-gray-800 rounded transition-colors"
          class:bg-gray-800={isTerminalVisible}
          class:text-white={isTerminalVisible}
          on:click={toggleTerminal}
          title="Toggle Terminal"
        >
          <TerminalIcon size={16} />
          <span class="hidden lg:inline">Terminal</span>
        </button>
      </div>

      <!-- Mobile Menu Button -->
      <button
        class="mobile-menu-btn md:hidden p-2 text-gray-300 hover:text-white hover:bg-gray-800 rounded transition-colors"
        on:click={toggleMobileMenu}
        title="Toggle Menu"
      >
        {#if isMobileMenuOpen}
          <X size={20} />
        {:else}
          <Menu size={20} />
        {/if}
      </button>
    </div>
  </div>

  <!-- Mobile Menu Dropdown -->
  {#if isMobileMenuOpen}
    <div class="mobile-menu md:hidden bg-gray-900 border-b border-gray-800 p-3 flex-shrink-0">
      <div class="grid grid-cols-3 gap-2">
        <button
          class="mobile-toggle-btn flex flex-col items-center space-y-1 p-2 text-gray-300 hover:text-white hover:bg-gray-800 rounded transition-colors"
          class:bg-gray-800={isFileTreeVisible}
          class:text-white={isFileTreeVisible}
          on:click={() => { toggleFileTree(); isMobileMenuOpen = false; }}
        >
          <PanelLeft size={20} />
          <span class="text-xs">Files</span>
        </button>

        <button
          class="mobile-toggle-btn flex flex-col items-center space-y-1 p-2 text-gray-300 hover:text-white hover:bg-gray-800 rounded transition-colors"
          class:bg-gray-800={isOutputPanelVisible}
          class:text-white={isOutputPanelVisible}
          on:click={() => { toggleOutputPanel(); isMobileMenuOpen = false; }}
        >
          <FileOutput size={20} />
          <span class="text-xs">Output</span>
        </button>

        <button
          class="mobile-toggle-btn flex flex-col items-center space-y-1 p-2 text-gray-300 hover:text-white hover:bg-gray-800 rounded transition-colors"
          class:bg-gray-800={isTerminalVisible}
          class:text-white={isTerminalVisible}
          on:click={() => { toggleTerminal(); isMobileMenuOpen = false; }}
        >
          <TerminalIcon size={20} />
          <span class="text-xs">Terminal</span>
        </button>
      </div>
    </div>
  {/if}

  <!-- Main Content Area -->
  <div class="main-content flex-1 flex min-h-0 overflow-hidden">
    {#if !isSocketReady && connectionError}
      <!-- Connection Error State -->
      <div class="flex-1 flex items-center justify-center p-4 bg-gray-950">
        <div class="text-center max-w-md w-full">
          <div class="text-red-400 mb-6">
            <h2 class="text-xl font-bold mb-3 text-white">Connection Error</h2>
            <p class="text-gray-300 mb-6 leading-relaxed text-sm">{connectionError}</p>
            <button 
              on:click={retryConnection}
              class="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors font-medium text-sm w-full"
            >
              🔄 Retry Connection
            </button>
          </div>

          <div class="mt-8 text-xs text-gray-500">
            <p>Make sure your server is running on port 3001</p>
          </div>
        </div>
      </div>
    {:else if !isSocketReady}
      <!-- Loading State -->
      <div class="flex-1 flex items-center justify-center bg-gray-950">
        <div class="text-center">
          <div class="animate-spin w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full mx-auto mb-4"></div>
          <p class="text-blue-400 text-base font-medium">Connecting to server...</p>
          <p class="text-gray-500 text-xs mt-2">Establishing socket connections</p>
        </div>
      </div>
    {:else}
      <!-- Main Application Layout -->
      <div class="app-layout flex flex-1 min-h-0 overflow-hidden">

        <!-- Left Panel (File Tree) - Hidden on mobile by default, toggleable -->
        {#if isFileTreeVisible}
          <div class="left-panel w-full sm:w-64 flex-shrink-0 flex overflow-hidden bg-gray-950 border-r border-gray-800 transition-all duration-300 md:w-64 absolute z-10 md:relative md:z-auto h-full md:h-auto">
            <Sidebar />
            <Explorer />
          </div>
        {/if}

        <!-- Main Editor Section - Expands to full when panels are hidden -->
        <div class="editor-section flex-1 basis-0 min-w-0 flex flex-col overflow-hidden bg-gray-950">

          <!-- File Tab Header -->
          <div class="file-header bg-gray-900 border-b border-gray-800 px-3 py-2 flex items-center justify-between flex-shrink-0">
            <div class="flex items-center space-x-2 min-w-0">
              <!-- Updated: Use imported PNG icon as img -->
              <img src={fileIcon} alt="File icon" class="w-5 h-5 object-contain" />

              <span class="text-sm font-medium text-white truncate">{getFileName(currentFile)}</span>

              {#if !isFileLoaded}
                <span class="text-xs text-blue-400 animate-pulse flex items-center">
                  Loading...
                </span>
              {:else if currentContent.length > 0}
                <span class="text-xs text-gray-400 bg-gray-800 px-1 py-0.5 rounded hidden sm:inline">
                  {currentContent.length} chars
                </span>
              {/if}
            </div>

            <div class="flex items-center space-x-2 flex-shrink-0">
              <button 
                on:click={saveCurrentFile}
                class="text-xs px-2 py-1 bg-gray-800 hover:bg-gray-700 text-gray-200 rounded transition-colors"
                disabled={!isFileLoaded}
                title="Save file (Ctrl+S)"
              >
                💾 <span class="hidden md:inline">Save</span>
              </button>

              <div class="flex items-center space-x-1">
                <div class="w-2 h-2 rounded-full {getStatusClass()}"></div>
                <span class="text-xs text-gray-400 uppercase font-medium hidden sm:inline">
                  {getFileExtension(currentFile) || 'TXT'} • {getStatusText()}
                </span>
              </div>
            </div>
          </div>

          <!-- Editor Body (Editor + Output Panel) - Adjusts to full height/width -->
          <div class="editor-body flex-1 min-h-0 flex overflow-hidden flex-col md:flex-row">
            
            <!-- Code Editor - Expands fully when output is hidden, with dynamic height -->
            <div class="editor-wrapper flex-1 basis-0 min-w-0 overflow-hidden bg-gray-950 md:h-auto" style:height={editorHeight}>
              {#key `editor-${currentFile}-${editorKey}`}
                <CodeEditor 
                  modelPath={currentFile} 
                  bind:value={currentContent}
                />
              {/key}
            </div>
            
            <!-- Output Panel - Stacks below editor on mobile, side on desktop -->
            {#if isOutputPanelVisible}
              <div class="output-container w-full md:w-80 border-t md:border-t-0 md:border-l border-gray-800 flex-shrink-0 h-auto md:h-auto min-h-[200px] transition-all duration-300 bg-gray-950">
                <OutputPanel />
              </div>
            {/if}
          </div>
          
          <!-- Terminal Section - Hidden stacks below, adjusts editor height -->
          {#if isTerminalVisible}
            <div class="terminal-container h-40 md:h-48 border-t border-gray-800 flex-shrink-0 bg-gray-950 transition-all duration-300 overflow-hidden">
              <Terminal />
            </div>
          {/if}
        </div>
      </div>
    {/if}
  </div>
</div>

{#if children}
  {@render children()}
{/if}

<style>
  .ide-layout {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  }

  .control-bar {
    background: linear-gradient(135deg, #1f2937 0%, #111827 100%);
  }

  .file-header {
    background: linear-gradient(135deg, #1f2937 0%, #111827 100%);
  }

  .editor-wrapper,
  .editor-section,
  .editor-body,
  .terminal-container,
  .left-panel {
    background-color: #0f172a;
    min-height: 0;
    min-width: 0;
  }

  .terminal-container {
    background-color: #020617 !important;
    border-color: #1f2937;
  }

  .left-panel,
  .output-container,
  .terminal-container {
    transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
  }

  .toggle-btn, .mobile-toggle-btn, .mobile-menu-btn {
    transition: all 0.2s ease;
  }

  .toggle-btn:hover, .mobile-toggle-btn:hover, .mobile-menu-btn:hover {
    transform: translateY(-1px);
  }

  .mobile-menu {
    animation: slideDown 0.2s ease-out;
  }

  @keyframes slideDown {
    from {
      opacity: 0;
      transform: translateY(-10px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  /* Enhanced Responsiveness - No JS in CSS */
  @media (max-width: 768px) {
    .editor-body {
      flex-direction: column;
    }

    .output-container {
      width: 100% !important;
      border-left: none !important;
      border-top: 1px solid #1f2937;
    }

    .terminal-container {
      height: 180px;
    }

    .left-panel {
      width: 100% !important;
      position: absolute;
      z-index: 20;
      height: calc(100% - 4rem); /* Adjust for header */
    }
  }

  @media (max-width: 640px) {
    .control-bar {
      padding-left: 1rem;
      padding-right: 1rem;
    }

    .file-header {
      padding-left: 1rem;
      padding-right: 1rem;
    }
  }

  :global(*::-webkit-scrollbar) {
    width: 6px;
    height: 6px;
  }

  :global(*::-webkit-scrollbar-track) {
    background: #111827;
  }

  :global(*::-webkit-scrollbar-thumb) {
    background: #374151;
    border-radius: 3px;
  }

  :global(*::-webkit-scrollbar-thumb:hover) {
    background: #4b5563;
  }

  .toggle-btn:focus,
  .mobile-toggle-btn:focus,
  .mobile-menu-btn:focus {
    outline: 2px solid #3b82f6;
    outline-offset: 2px;
  }
</style>
