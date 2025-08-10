import type { Namespace, Socket } from 'socket.io';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import * as chokidar from 'chokidar';

const ROOT = path.resolve('user_data', 'workspace');

// File watcher instance
let fileWatcher: chokidar.FSWatcher | null = null;

interface FileNode {
  name: string;
  type: 'file' | 'directory';
  path: string;
  expanded?: boolean;
  children?: FileNode[];
}

export function setupFSNamespace(ns: Namespace) {
  ns.on('connection', (socket: Socket) => {
    console.log('FS client connected:', socket.id);
    
    // Initialize file watcher when first client connects
    if (!fileWatcher) {
      initializeFileWatcher(ns);
    }

    // ✅ Get hierarchical file tree
    socket.on('getFileTree', async () => {
      try {
        const tree = await buildFileTree(ROOT);
        socket.emit('fileTree', tree);
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        socket.emit('error', { message: 'Failed to get file tree', error: err.message });
      }
    });

    // ✅ Read directory with error handling
    socket.on('readDir', async (relPath: string) => {
      try {
        const fullPath = path.join(ROOT, relPath || '.');
        const items = await fs.readdir(fullPath, { withFileTypes: true });
        const processedItems = items.map(item => ({
          name: item.name,
          isDirectory: item.isDirectory(),
          isFile: item.isFile(),
          type: item.isDirectory() ? 'directory' : 'file'
        }));
        console.log(`📂 Read directory ${relPath}: ${processedItems.length} items`);
        socket.emit('dir', { relPath: relPath || '.', items: processedItems });
      } catch (error: unknown) {
        const err = error instanceof Error ? error : new Error(String(error));
        console.error(`❌ Failed to read directory ${relPath}:`, err.message);
        socket.emit('error', { message: 'Failed to read directory', path: relPath });
      }
    });

    // ✅ Read file with error handling
    socket.on('readFile', async (relPath: string) => {
      try {
        const fullPath = path.join(ROOT, relPath);
        const content = await fs.readFile(fullPath, 'utf8');
        socket.emit('file', { rel: relPath, content });
        console.log(`📄 Read file: ${relPath}`);
      } catch (error: unknown) {
        const err = error instanceof Error ? error : new Error(String(error));
        console.error(`❌ Failed to read file ${relPath}:`, err.message);
        socket.emit('error', { message: 'Failed to read file', path: relPath });
      }
    });

    // ✅ Write file with directory creation
    socket.on('writeFile', async ({ rel, content }: { rel: string; content: string }) => {
      try {
        const fullPath = path.join(ROOT, rel);
        const dir = path.dirname(fullPath);
        
        // Ensure directory exists
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(fullPath, content, 'utf8');
        
        socket.emit('fileWritten', { rel, success: true });
        console.log(`✅ File written: ${rel}`);
      } catch (error: unknown) {
        const err = error instanceof Error ? error : new Error(String(error));
        console.error(`❌ Failed to write file ${rel}:`, err.message);
        socket.emit('error', { message: 'Failed to write file', path: rel });
      }
    });

    // ✅ Create file with default content
    socket.on('createFile', async ({ rel, content = '' }: { rel: string; content?: string }) => {
      try {
        const fullPath = path.join(ROOT, rel);
        const dir = path.dirname(fullPath);
        await fs.mkdir(dir, { recursive: true });
        
        let fileContent = content;
        if (!content) {
          const extension = path.extname(rel).toLowerCase();
          if (extension === '.java') {
            const baseName = path.parse(rel).name;
            const className = baseName.charAt(0).toUpperCase() + baseName.slice(1);
            fileContent = createJavaContent(className);
          } else {
            fileContent = getDefaultContentForExtension(extension);
          }
        }
        
        await fs.writeFile(fullPath, fileContent, 'utf8');
        socket.emit('fileCreated', { rel, success: true });
        
        // Send updated file tree
        const tree = await buildFileTree(ROOT);
        ns.emit('fileTree', tree);
        
        console.log(`✅ File created: ${rel}`);
      } catch (error: unknown) {
        const err = error instanceof Error ? error : new Error(String(error));
        console.error(`❌ Failed to create file ${rel}:`, err.message);
        socket.emit('error', { message: `Failed to create file: ${err.message}` });
      }
    });

    // ✅ Create folder
    socket.on('createFolder', async ({ rel }: { rel: string }) => {
      try {
        const fullPath = path.join(ROOT, rel);
        await fs.mkdir(fullPath, { recursive: true });
        socket.emit('fileCreated', { rel, success: true });
        
        // Send updated file tree
        const tree = await buildFileTree(ROOT);
        ns.emit('fileTree', tree);
        
        console.log(`✅ Folder created: ${rel}`);
      } catch (error: unknown) {
        const err = error instanceof Error ? error : new Error(String(error));
        console.error(`❌ Failed to create folder ${rel}:`, err.message);
        socket.emit('error', { message: `Failed to create folder: ${err.message}` });
      }
    });

    // ✅ Rename file/folder
    socket.on('renameFile', async ({ oldPath, newPath }: { oldPath: string; newPath: string }) => {
      try {
        const oldFullPath = path.join(ROOT, oldPath);
        const newFullPath = path.join(ROOT, newPath);
        const newDir = path.dirname(newFullPath);
        
        await fs.mkdir(newDir, { recursive: true });
        await fs.rename(oldFullPath, newFullPath);
        socket.emit('fileRenamed', { oldPath, newPath, success: true });
        
        // Send updated file tree
        const tree = await buildFileTree(ROOT);
        ns.emit('fileTree', tree);
        
        console.log(`✅ File renamed: ${oldPath} → ${newPath}`);
      } catch (error: unknown) {
        const err = error instanceof Error ? error : new Error(String(error));
        console.error(`❌ Failed to rename ${oldPath} to ${newPath}:`, err.message);
        socket.emit('error', { message: `Failed to rename: ${err.message}` });
      }
    });

    // ✅ Delete file/folder
    socket.on('deleteFile', async (relPath: string) => {
      try {
        const fullPath = path.join(ROOT, relPath);
        const stats = await fs.stat(fullPath);
        
        if (stats.isDirectory()) {
          await fs.rmdir(fullPath, { recursive: true });
        } else {
          await fs.unlink(fullPath);
        }
        
        socket.emit('fileDeleted', { rel: relPath, success: true });
        
        // Send updated file tree
        const tree = await buildFileTree(ROOT);
        ns.emit('fileTree', tree);
        
        console.log(`✅ Deleted: ${relPath}`);
      } catch (error: unknown) {
        const err = error instanceof Error ? error : new Error(String(error));
        console.error(`❌ Failed to delete ${relPath}:`, err.message);
        socket.emit('error', { message: `Failed to delete: ${err.message}` });
      }
    });

    socket.on('disconnect', (reason: string) => {
      console.log('FS client disconnected:', socket.id, reason);
      
      // Clean up watcher if no more clients
      const clientsCount = ns.sockets.size;
      if (clientsCount === 0 && fileWatcher) {
        fileWatcher.close();
        fileWatcher = null;
        console.log('File watcher stopped - no active clients');
      }
    });
  });
}

// ✅ Build hierarchical file tree
async function buildFileTree(rootPath: string, relativePath: string = ''): Promise<FileNode[]> {
  try {
    const fullPath = path.join(rootPath, relativePath);
    const items = await fs.readdir(fullPath, { withFileTypes: true });
    const tree: FileNode[] = [];

    for (const item of items) {
      const itemRelativePath = path.join(relativePath, item.name);
      const node: FileNode = {
        name: item.name,
        type: item.isDirectory() ? 'directory' : 'file',
        path: itemRelativePath,
        expanded: false,
        children: item.isDirectory() ? await buildFileTree(rootPath, itemRelativePath) : undefined
      };
      tree.push(node);
    }

    // Sort: directories first, then files
    return tree.sort((a, b) => {
      if (a.type !== b.type) {
        return a.type === 'directory' ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    });
  } catch (error) {
    console.error('Error building file tree:', error);
    return [];
  }
}

// ✅ Enhanced file watcher for real-time updates
function initializeFileWatcher(ns: Namespace) {
  console.log('🔍 Initializing file system watcher for:', ROOT);
  
  fileWatcher = chokidar.watch(ROOT, {
    ignored: [
      '**/node_modules/**',
      '**/.git/**',
      '**/.*',
      '**/*.tmp',
      '**/*.swp',
      '**/*.log'
    ],
    persistent: true,
    ignoreInitial: true,
    followSymlinks: false,
    depth: 10,
    interval: 50,
    binaryInterval: 150,
    usePolling: true,
    awaitWriteFinish: {
      stabilityThreshold: 100,
      pollInterval: 50
    }
  });

  // File/directory change handlers
  fileWatcher.on('add', async (filePath: string) => {
    const relativePath = path.relative(ROOT, filePath);
    console.log(`📄 File created via terminal: ${relativePath}`);
    const tree = await buildFileTree(ROOT);
    ns.emit('fileTree', tree);
  });

  fileWatcher.on('addDir', async (dirPath: string) => {
    const relativePath = path.relative(ROOT, dirPath);
    console.log(`📁 Directory created via terminal: ${relativePath}`);
    const tree = await buildFileTree(ROOT);
    ns.emit('fileTree', tree);
  });

  fileWatcher.on('unlink', async (filePath: string) => {
    const relativePath = path.relative(ROOT, filePath);
    console.log(`🗑️ File deleted: ${relativePath}`);
    const tree = await buildFileTree(ROOT);
    ns.emit('fileTree', tree);
  });

  fileWatcher.on('unlinkDir', async (dirPath: string) => {
    const relativePath = path.relative(ROOT, dirPath);
    console.log(`🗑️ Directory deleted: ${relativePath}`);
    const tree = await buildFileTree(ROOT);
    ns.emit('fileTree', tree);
  });

  fileWatcher.on('change', async (filePath: string) => {
    const relativePath = path.relative(ROOT, filePath);
    console.log(`✏️ File modified: ${relativePath}`);
    ns.emit('fileSystemChange', {
      type: 'fileModified',
      path: relativePath
    });
  });

  fileWatcher.on('error', (err: unknown) => {
    const error = err instanceof Error ? err : new Error(String(err));
    console.error('🚨 File watcher error:', error);
    ns.emit('watcherError', { error: error.message });
  });

  console.log('✅ File system watcher initialized successfully');
}

// ✅ Default content for different file types
function getDefaultContentForExtension(extension: string): string {
  const defaults: Record<string, string> = {
    '.js': `// JavaScript File
console.log("Hello, JavaScript!");

function greet(name) {
    return "Hello, " + name + "!";
}

const message = greet("World");
console.log(message);`,

    '.py': `# Python File
def greet(name: str) -> str:
    return f"Hello, {name}!"

def main():
    print("=== Python Program ===")
    name = "Python"
    print(greet(name))
    
    numbers = [1, 2, 3, 4, 5]
    squares = [x**2 for x in numbers]
    print(f"Squares: {squares}")

if __name__ == "__main__":
    main()`,

    '.ts': `// TypeScript File
interface User {
    name: string;
    age: number;
}

function greet(user: User): string {
    return \`Hello, \${user.name}! You are \${user.age} years old.\`;
}

const user: User = { name: "Developer", age: 25 };
console.log(greet(user));`,

    '.html': `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>HTML Document</title>
</head>
<body>
    <h1>Hello, World!</h1>
    <p>This is a new HTML file.</p>
</body>
</html>`,

    '.css': `/* CSS File */
body {
    font-family: Arial, sans-serif;
    margin: 0;
    padding: 20px;
    background-color: #f0f0f0;
}

h1 {
    color: #333;
    text-align: center;
}

.container {
    max-width: 800px;
    margin: 0 auto;
    background: white;
    padding: 20px;
    border-radius: 8px;
    box-shadow: 0 2px 4px rgba(0,0,0,0.1);
}`,

    '.json': `{
  "name": "new-project",
  "version": "1.0.0",
  "description": "A new project",
  "main": "index.js",
  "scripts": {
    "start": "node index.js",
    "dev": "node index.js"
  }
}`,

    '.md': `# New Document

This is a new Markdown file.

## Features

- Easy to write
- Easy to read
- Supports **bold** and *italic* text

## Code Example

\`\`\`javascript
console.log("Hello, World!");
\`\`\`
`
  };
  
  return defaults[extension] || `// New ${extension} file\n`;
}

// ✅ Java content helper
function createJavaContent(className: string): string {
  return `public class ${className} {
    public static void main(String[] args) {
        System.out.println("=== Java Program Output ===");
        System.out.println("Hello from ${className}!");
        
        ${className} instance = new ${className}();
        instance.greet("Java Developer");
        
        System.out.println("=== Program completed successfully ===");
    }
    
    public void greet(String name) {
        System.out.println("Hello, " + name + "!");
    }
}`;
}
