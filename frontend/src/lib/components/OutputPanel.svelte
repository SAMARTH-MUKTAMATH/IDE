<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { Copy, Download, ExternalLink, Play, Square, ChevronDown, ChevronUp, ChevronRight, X, Maximize2 } from '@lucide/svelte';

  let output = 'Output Panel Ready\nRun your code to see results here...';
  let isRunning = false;
  let isCollapsed = false;
  let lastCommand = '';
  let exitCode = 0;
  let isSuccess = true;
  let source = '';
  let outputContainer: HTMLElement;
  let isMinimized = false;

  // ✅ Function to make URLs clickable
  function makeUrlsClickable(text: string): string {
    return text.replace(
      /(https?:\/\/[^\s<>"'`]+|(?:localhost|127\.0\.0\.1|0\.0\.0\.0):[0-9]+(?:\/[^\s<>"'`]*)?)/gi,
      '<a href="$1" target="_blank" class="output-link" title="Ctrl+Click to open $1">$1</a>'
    );
  }

  // ✅ ENHANCED: Process output with proper line breaks
  function processOutput(rawOutput: string): string {
    // First escape HTML entities
    let processed = rawOutput
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
    
    // ✅ NEW: Convert all line breaks to <br> tags
    processed = processed
      .replace(/\r\n/g, '<br>')  // Windows line endings
      .replace(/\n/g, '<br>')    // Unix line endings
      .replace(/\r/g, '<br>');   // Old Mac line endings
    
    // Make URLs clickable
    processed = makeUrlsClickable(processed);
    
    return processed;
  }

  // ✅ Handle code output events
  function handleCodeOutput(event: Event) {
    const customEvent = event as CustomEvent;
    const data = customEvent.detail;
    
    output = processOutput(data.output || '');
    isRunning = data.isRunning || false;
    lastCommand = data.command || '';
    exitCode = data.exitCode || 0;
    isSuccess = data.isSuccess !== false;
    source = data.source || '';
    
    // Auto-expand and show when new output arrives
    isCollapsed = false;
    isMinimized = false;
    setTimeout(scrollToBottom, 100);
  }

  // ✅ Copy output
  async function copyOutput() {
    try {
      const plainText = output.replace(/<[^>]*>/g, '').replace(/<br>/g, '\n');
      await navigator.clipboard.writeText(plainText);
      console.log('✅ Output copied');
    } catch (err) {
      console.error('❌ Copy failed:', err);
    }
  }

  // ✅ Download output
  function downloadOutput() {
    const plainText = output.replace(/<[^>]*>/g, '').replace(/<br>/g, '\n');
    const blob = new Blob([plainText], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `output-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // ✅ Clear output
  function clearOutput() {
    output = 'Output cleared<br>Run your code to see new results...';
    lastCommand = '';
    exitCode = 0;
    isSuccess = true;
    source = '';
  }

  // ✅ Toggle collapse
  function toggleCollapse() {
    isCollapsed = !isCollapsed;
  }

  // ✅ Minimize to right
  function minimizeToRight() {
    isMinimized = true;
  }

  // ✅ Restore from right
  function restoreFromRight() {
    isMinimized = false;
  }

  // ✅ Scroll to bottom
  function scrollToBottom() {
    if (outputContainer) {
      outputContainer.scrollTop = outputContainer.scrollHeight;
    }
  }

  let eventListenerCleanup: () => void;

  onMount(() => {
    const codeOutputListener = (event: Event) => handleCodeOutput(event);
    window.addEventListener('code-output', codeOutputListener);

    eventListenerCleanup = () => {
      window.removeEventListener('code-output', codeOutputListener);
    };
  });

  onDestroy(() => {
    if (eventListenerCleanup) {
      eventListenerCleanup();
    }
  });

  $: if (output && !isCollapsed && !isMinimized) {
    setTimeout(scrollToBottom, 50);
  }
</script>

<!-- ✅ Output Panel with black background -->
<div class="output-panel-container h-full w-full bg-black border-l border-gray-600 flex flex-col relative">
  
  <!-- ✅ Show Button (when minimized to right) -->
  {#if isMinimized}
    <button
      class="show-panel-btn absolute top-4 right-4 bg-gray-700 hover:bg-gray-600 text-white p-2 rounded-full shadow-lg transition-all z-10"
      on:click={restoreFromRight}
      title="Show Output Panel"
    >
      <ChevronRight size={16} class="rotate-180" />
    </button>
  {/if}

  <!-- ✅ Main Panel Content -->
  <div 
    class="panel-content transition-transform duration-300 h-full flex flex-col"
    class:translate-x-full={isMinimized}
  >
    <!-- ✅ Header Bar (improved design) -->
    <div class="output-header flex items-center justify-between px-3 py-2 bg-gray-900 border-b border-gray-600 flex-shrink-0">
      <div class="flex items-center space-x-2">
        <!-- ✅ Collapse Toggle -->
        <button
          class="text-gray-400 hover:text-white transition-colors p-1 rounded hover:bg-gray-700"
          on:click={toggleCollapse}
          title={isCollapsed ? 'Expand Panel' : 'Collapse Panel'}
        >
          {#if isCollapsed}
            <ChevronDown size={14} />
          {:else}
            <ChevronUp size={14} />
          {/if}
        </button>
        
        <!-- ✅ Status Icon & Title -->
        <div class="flex items-center space-x-2">
          {#if isRunning}
            <div class="animate-spin">
              <Play size={12} class="text-green-400" />
            </div>
          {:else}
            <Square size={12} class={isSuccess ? 'text-green-400' : 'text-red-400'} />
          {/if}
          
          <h3 class="text-sm font-semibold text-gray-200">
            Output
          </h3>
        </div>
        
        <!-- ✅ Command Info -->
        {#if lastCommand && !isCollapsed}
          <span class="text-xs text-gray-400 bg-gray-800 px-2 py-1 rounded max-w-24 truncate">
            {lastCommand}
          </span>
        {/if}
      </div>
      
      <!-- ✅ Action Buttons -->
      <div class="flex items-center space-x-1">
        {#if !isCollapsed}
          <span class="text-xs text-gray-500">
            {output.replace(/<[^>]*>/g, '').length} chars
          </span>
          
          {#if exitCode !== undefined}
            <span class="text-xs flex items-center space-x-1">
              <span class="text-gray-500">Exit:</span>
              <span class={exitCode === 0 ? 'text-green-400' : 'text-red-400'}>
                {exitCode}
              </span>
            </span>
          {/if}
          
          <button
            class="p-1.5 text-gray-400 hover:text-gray-200 hover:bg-gray-700 rounded transition-colors"
            on:click={copyOutput}
            title="Copy Output"
          >
            <Copy size={12} />
          </button>
          
          <button
            class="p-1.5 text-gray-400 hover:text-gray-200 hover:bg-gray-700 rounded transition-colors"
            on:click={downloadOutput}
            title="Download Output"
          >
            <Download size={12} />
          </button>
          
          <button
            class="p-1.5 text-gray-400 hover:text-gray-200 hover:bg-gray-700 rounded transition-colors"
            on:click={clearOutput}
            title="Clear Output"
          >
            <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/>
            </svg>
          </button>
        {/if}
        
        <!-- ✅ Minimize to Right Button -->
        <button
          class="p-1.5 text-gray-400 hover:text-gray-200 hover:bg-gray-700 rounded transition-colors"
          on:click={minimizeToRight}
          title="Hide Panel"
        >
          <ChevronRight size={12} />
        </button>
      </div>
    </div>
    
    <!-- ✅ Content Area (black background, proper line breaks) -->
    {#if !isCollapsed}
      <div 
        bind:this={outputContainer}
        class="output-content flex-1 overflow-y-auto p-4 bg-black text-gray-100 font-mono text-sm leading-relaxed"
      >
        {#if output.trim()}
          <!-- ✅ NEW: Use div instead of pre for proper <br> rendering -->
          <div class="output-text whitespace-pre-wrap break-words select-text w-full">{@html output}</div>
        {:else}
          <div class="text-gray-500 text-center py-16">
            <div class="bg-gray-800 p-6 rounded-lg border border-gray-700">
              <ExternalLink size={40} class="mx-auto mb-4 opacity-30" />
              <p class="text-lg mb-2 text-gray-300">Output Panel</p>
              <p class="text-sm text-gray-500">Ready to display execution results</p>
              <div class="mt-4 text-xs text-gray-600">
                <p>• Run code to see output here</p>
                <p>• URLs will be clickable</p>
                <p>• Copy, download, or clear results</p>
              </div>
            </div>
          </div>
        {/if}
      </div>
      
      <!-- ✅ Status Footer (improved design) -->
      <div class="output-footer px-4 py-2 bg-gray-900 border-t border-gray-600 flex-shrink-0">
        <div class="flex items-center justify-between text-xs text-gray-500">
          <div class="flex items-center space-x-3">
            <span>{output.replace(/<[^>]*>/g, '').length} characters</span>
            {#if source}
              <span class="bg-gray-800 px-2 py-1 rounded text-xs text-gray-400">
                {source}
              </span>
            {/if}
          </div>
          
          <div class="flex items-center space-x-2">
            {#if isRunning}
              <span class="text-yellow-400 flex items-center space-x-1">
                <div class="w-2 h-2 bg-yellow-400 rounded-full animate-pulse"></div>
                <span>Running</span>
              </span>
            {:else}
              <span class={isSuccess ? 'text-green-400' : 'text-red-400'}>
                {isSuccess ? '✅ Success' : '❌ Failed'}
              </span>
            {/if}
          </div>
        </div>
      </div>
    {/if}
  </div>
</div>

<style>
  /* ✅ Clickable URLs */
  :global(.output-link) {
    color: #3b8eea !important;
    text-decoration: underline !important;
    cursor: pointer !important;
    font-weight: 600 !important;
    transition: all 0.2s ease !important;
  }
  
  :global(.output-link:hover) {
    color: #6fa8ff !important;
    background-color: rgba(59, 142, 234, 0.2) !important;
    padding: 2px 4px !important;
    border-radius: 4px !important;
    box-shadow: 0 0 10px rgba(59, 142, 234, 0.3) !important;
  }
  
  /* ✅ Panel Styling - Black Background */
  .output-panel-container {
    background-color: #000000;
  }
  
  .output-header {
    background-color: #111827;
    border-color: #4b5563;
  }
  
  .output-content {
    background-color: #000000;
    color: #e5e7eb;
  }
  
  .output-footer {
    background-color: #111827;
    border-color: #4b5563;
  }
  
  /* ✅ Output Text Styling */
  .output-text {
    font-family: 'Cascadia Code', 'Fira Code', 'Monaco', 'Menlo', 'Ubuntu Mono', monospace;
    line-height: 1.5;
    word-wrap: break-word;
  }
  
  /* ✅ Scrollbar Styling */
  .output-content::-webkit-scrollbar {
    width: 8px;
  }
  
  .output-content::-webkit-scrollbar-track {
    background: #111827;
  }
  
  .output-content::-webkit-scrollbar-thumb {
    background: #4b5563;
    border-radius: 4px;
  }
  
  .output-content::-webkit-scrollbar-thumb:hover {
    background: #6b7280;
  }

  .output-content ::selection {
    background: rgba(100, 149, 237, 0.3);
    color: #ffffff;
  }

  .select-text {
    -webkit-user-select: text;
    -moz-user-select: text;
    -ms-user-select: text;
    user-select: text;
  }

  /* ✅ Button Effects */
  .output-header button, .show-panel-btn {
    transition: all 0.2s ease;
  }

  .output-header button:hover {
    transform: scale(1.05);
  }

  .show-panel-btn {
    backdrop-filter: blur(10px);
  }

  /* ✅ Panel Slide Animation */
  .panel-content {
    transition: transform 0.3s cubic-bezier(0.4, 0, 0.2, 1);
  }

  /* ✅ Responsive adjustments */
  @media (max-width: 768px) {
    .output-header {
      padding: 0.5rem;
    }
    
    .output-content {
      padding: 1rem;
      font-size: 0.8rem;
    }
  }
</style>
