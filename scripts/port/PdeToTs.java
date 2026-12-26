// PdeToTs - translates the Processing sketch to TypeScript modules, one per .pde file.
//
//   scripts/port/port.sh [Module ...]      (the normal way)
//
// It does not parse anything itself. javac parses AND type-checks the Java that
// Processing generates, and this walks javac's typed tree. That is what makes the
// result trustworthy: whether `a / b` is an integer division, which of two
// overloads is called, or whether a name means a field of the scene or of the
// sketch is javac's answer, not a guess.
//
// What it changes on purpose:
//   - an inner class becomes a module class; if it uses its scene's fields it gets
//     the scene as `outer`
//   - an interface with one method that only lambdas implement becomes a function type
//   - overloads: a short version that only calls a longer one becomes default
//     arguments; others get a suffix (listed in the report)
//   - ArrayList / HashMap / HashSet become arrays / Map / Set
//
// It is a one-way, throwaway tool: once a module is ported and passes its parity
// test, the TypeScript is the source and is edited by hand.
import com.sun.source.tree.CaseTree;
import com.sun.source.util.Trees;
import com.sun.tools.javac.api.*;
import com.sun.tools.javac.code.*;
import com.sun.tools.javac.code.Symbol.*;
import com.sun.tools.javac.tree.*;
import com.sun.tools.javac.tree.JCTree.*;
import java.nio.file.*;
import java.util.*;
import java.util.stream.*;
import javax.lang.model.element.ElementKind;
import javax.tools.*;

public class PdeToTs {
  static final String SKETCH = "Music_Visualizer_CK";
  static final Set<String> RESERVED = Set.of("in", "function", "let", "var", "delete", "export", "arguments", "typeof", "with",
      "yield", "await", "debugger", "eval", "undefined", "async", "of", "number", "string", "Map", "Set", "Math", "Number", "app");
  static final int BIG_FACTOR = 1 << 16; // int products with a constant this large can pass 2^53 or wrap in Java

  static String source;
  static Path outFolder;
  static com.sun.tools.javac.code.Types types;
  static ClassSymbol sketch;
  static final List<Module> modules = new ArrayList<>();
  static final Map<Symbol, Module> moduleOf = new HashMap<>();
  static final Map<Symbol, String> renamed = new HashMap<>();
  static final Map<ClassSymbol, JCClassDecl> classDecls = new HashMap<>();
  static final Map<MethodSymbol, JCMethodDecl> methodDecls = new HashMap<>();
  static final Map<MethodSymbol, MethodSymbol> foldedInto = new HashMap<>();
  static final Map<MethodSymbol, Map<Integer, JCExpression>> defaults = new HashMap<>();
  static final Set<ClassSymbol> needsOuter = new HashSet<>();
  static final Set<ClassSymbol> functionTypes = new HashSet<>();
  static final Set<Symbol> writtenElsewhere = new HashSet<>();
  static final Map<Symbol, Set<Module>> writers = new HashMap<>();
  static final List<String> report = new ArrayList<>();
  static final List<int[]> comments = new ArrayList<>(); // start, end

  static class Module {
    String pde, path;
    int from, to; // character range in the generated Java
    final List<JCTree> members = new ArrayList<>();
    final TreeMap<String, TreeSet<String>> imports = new TreeMap<>();
    final TreeMap<String, TreeSet<String>> typeImports = new TreeMap<>();
    final Set<String> calledNames = new HashSet<>();
    void use(String module, String name) { imports.computeIfAbsent(module, k -> new TreeSet<>()).add(name); }
  }

  public static void main(String[] args) throws Exception {
    Path java = Path.of(args[0]), map = Path.of(args[2]);
    String classPath = args[1];
    outFolder = Path.of(args[3]);
    Set<String> wanted = new HashSet<>(Arrays.asList(args).subList(4, args.length));
    source = Files.readString(java);
    JavacTool tool = JavacTool.create();
    StandardJavaFileManager files = tool.getStandardFileManager(null, null, null);
    JavacTaskImpl task = (JavacTaskImpl) tool.getTask(null, files, d -> { if (d.getKind() == Diagnostic.Kind.ERROR) System.err.println(d); },
        List.of("-cp", classPath, "-proc:none", "-nowarn"), null, files.getJavaFileObjects(java));
    JCCompilationUnit unit = (JCCompilationUnit) task.parse().iterator().next();
    task.analyze();
    types = com.sun.tools.javac.code.Types.instance(task.getContext());
    JCClassDecl root = (JCClassDecl) unit.getTypeDecls().stream().filter(t -> t instanceof JCClassDecl c && c.name.contentEquals(SKETCH)).findFirst().get();
    sketch = root.sym;
    findComments();
    readModules(map, root);
    survey(root);
    for (Module module : modules) {
      if (!wanted.isEmpty() && !wanted.contains(module.pde)) continue;
      if (module.path.equals("-")) continue;
      new Emitter(module).run();
    }
    Files.createDirectories(outFolder);
    Files.writeString(outFolder.resolve("port-report.txt"), String.join("\n", new TreeSet<>(report)) + "\n");
  }

  // Lines "<pde name> <module path or -> <first line of the file in the generated Java>".
  static void readModules(Path map, JCClassDecl root) throws Exception {
    int[] lineStart = new int[(int) source.lines().count() + 2];
    int line = 1;
    lineStart[1] = 0;
    for (int i = 0; i < source.length(); i++) if (source.charAt(i) == '\n' && line + 1 < lineStart.length) lineStart[++line] = i + 1;
    for (String text : Files.readAllLines(map)) {
      String[] parts = text.split(" ");
      Module module = new Module();
      module.pde = parts[0];
      module.path = parts[1];
      module.from = lineStart[Integer.parseInt(parts[2])];
      if (!modules.isEmpty()) modules.get(modules.size() - 1).to = module.from;
      module.to = source.length();
      modules.add(module);
    }
    for (JCTree member : root.defs) {
      int at = start(member);
      Module module = modules.stream().filter(m -> at >= m.from && at < m.to).findFirst().orElse(null);
      if (module == null) continue;
      module.members.add(member);
      new TreeScanner() {
        @Override public void visitClassDef(JCClassDecl c) { moduleOf.put(c.sym, module); classDecls.put(c.sym, c); super.visitClassDef(c); }
        @Override public void visitMethodDef(JCMethodDecl m) { methodDecls.put(m.sym, m); super.visitMethodDef(m); }
      }.scan(member);
      if (member instanceof JCVariableDecl v) moduleOf.put(v.sym, module);
      if (member instanceof JCMethodDecl m) { moduleOf.put(m.sym, module); methodDecls.put(m.sym, m); }
    }
  }

  static int start(JCTree tree) { return TreeInfo.getStartPos(tree); }

  static void findComments() {
    for (int i = 0; i < source.length(); i++) {
      char c = source.charAt(i);
      if (c == '"' || c == '\'') {
        for (i++; source.charAt(i) != c; i++) if (source.charAt(i) == '\\') i++;
      } else if (c == '/' && source.charAt(i + 1) == '/') {
        int end = source.indexOf('\n', i);
        comments.add(new int[] {i, end});
        i = end;
      } else if (c == '/' && source.charAt(i + 1) == '*') {
        int end = source.indexOf("*/", i) + 2;
        comments.add(new int[] {i, end});
        i = end - 1;
      }
    }
  }

  // ── What must be known before the first line is written ───────────────────
  static void survey(JCClassDecl root) {
    // Interfaces that only lambdas and anonymous classes implement are functions.
    Set<ClassSymbol> implementedByName = new HashSet<>();
    Set<ClassSymbol> lambdaTypes = new HashSet<>();
    new TreeScanner() {
      @Override public void visitClassDef(JCClassDecl c) {
        boolean plainAnonymous = c.name.isEmpty() && c.defs.stream().noneMatch(d -> d instanceof JCVariableDecl);
        if (!plainAnonymous) for (Type t : c.sym.getInterfaces()) implementedByName.add((ClassSymbol) t.tsym);
        super.visitClassDef(c);
      }
      @Override public void visitLambda(JCLambda l) { lambdaTypes.add((ClassSymbol) l.type.tsym); super.visitLambda(l); }
    }.scan(root);
    for (JCClassDecl c : classDecls.values()) {
      if (c.sym.isInterface() && isFunctional(c.sym) && !implementedByName.contains(c.sym)) functionTypes.add(c.sym);
    }
    for (Module module : modules) for (JCTree member : module.members) surveyNames(module, member);
    classDecls.values().forEach(PdeToTs::clashingFields);
    groupsOfOverloads();
    outerNeeds();
  }

  static boolean isFunctional(ClassSymbol c) {
    try { return types.isFunctionalInterface(c); } catch (Exception e) { return false; }
  }

  static void surveyNames(Module module, JCTree member) {
    new TreeScanner() {
      @Override public void visitApply(JCMethodInvocation call) {
        if (call.meth instanceof JCIdent id && id.sym != null && (isSketchMember(id.sym))) module.calledNames.add(id.name.toString());
        super.visitApply(call);
      }
      @Override public void visitIdent(JCIdent id) {
        if (id.sym instanceof ClassSymbol) module.calledNames.add(id.name.toString());
        super.visitIdent(id);
      }
      void write(JCTree target) {
        Symbol s = TreeInfo.symbol(target);
        if (s != null && s.owner == sketch) writers.computeIfAbsent(s, k -> new HashSet<>()).add(module);
      }
      @Override public void visitAssign(JCAssign a) { write(a.lhs); super.visitAssign(a); }
      @Override public void visitAssignop(JCAssignOp a) { write(a.lhs); super.visitAssignop(a); }
      @Override public void visitUnary(JCUnary u) {
        if (u.getKind().name().contains("CREMENT")) write(u.arg);
        super.visitUnary(u);
      }
    }.scan(member);
  }

  static boolean isSketchMember(Symbol s) {
    return s.owner instanceof ClassSymbol c && (c == sketch || sketch.isSubClass(c, types)) && !(c.getQualifiedName().contentEquals("java.lang.Object"));
  }

  // Java lets a field and a method share a name; a JavaScript object does not.
  static void clashingFields(JCClassDecl c) {
    Set<String> methods = new HashSet<>();
    for (Type t = c.sym.type; t != null && t.tsym instanceof ClassSymbol s; t = types.supertype(t)) {
      s.members().getSymbols().forEach(m -> { if (m instanceof MethodSymbol) methods.add(m.name.toString()); });
      for (Type i : types.interfaces(t)) i.tsym.members().getSymbols().forEach(m -> { if (m instanceof MethodSymbol) methods.add(m.name.toString()); });
      if (classDecls.get(s) == null) break;
    }
    for (JCClassDecl sub : classDecls.values()) if (sub.sym != c.sym && sub.sym.isSubClass(c.sym, types)) {
      sub.sym.members().getSymbols().forEach(m -> { if (m instanceof MethodSymbol) methods.add(m.name.toString()); });
    }
    for (JCTree member : c.defs) if (member instanceof JCVariableDecl v && methods.contains(v.name.toString())) renamed.put(v.sym, v.name + "Value");
  }

  static MethodSymbol rootOf(MethodSymbol m) {
    if (!(m.owner instanceof ClassSymbol owner) || m.isConstructor() || owner == sketch) return m;
    for (Type t : types.closure(owner.type)) {
      if (t.tsym == owner || classDecls.get(t.tsym) == null) continue;
      for (Symbol s : t.tsym.members().getSymbolsByName(m.name)) {
        if (s instanceof MethodSymbol other && m.overrides(other, owner, types, false)) return rootOf(other);
      }
    }
    return m;
  }

  static void groupsOfOverloads() {
    Map<String, List<JCMethodDecl>> groups = new TreeMap<>();
    for (JCMethodDecl m : methodDecls.values()) {
      if (rootOf(m.sym) != m.sym) continue;
      ClassSymbol owner = (ClassSymbol) m.sym.owner;
      // Overloads can be spread over a class and its parents: group by the top class.
      ClassSymbol top = owner;
      while (types.supertype(top.type).tsym instanceof ClassSymbol up && classDecls.containsKey(up)) top = up;
      groups.computeIfAbsent((m.sym.isConstructor() ? owner : top).flatName() + "." + m.name, k -> new ArrayList<>()).add(m);
    }
    groups.forEach((name, group) -> {
      if (group.size() < 2) return;
      group.sort(Comparator.comparingInt((JCMethodDecl m) -> -m.params.size()).thenComparingInt(m -> m.pos));
      for (JCMethodDecl m : group) if (!foldDefault(m, group)) { /* stays */ }
      List<JCMethodDecl> kept = group.stream().filter(m -> !foldedInto.containsKey(m.sym)).toList();
      Set<String> taken = new HashSet<>();
      for (int i = kept.size() - 1; i >= 0; i--) { // the shortest keeps the plain name
        JCMethodDecl m = kept.get(i);
        String wanted = m.name.toString();
        if (!taken.add(wanted)) {
          wanted = m.name + "With" + m.params.stream().map(p -> capital(p.name.toString())).collect(Collectors.joining());
          if (!taken.add(wanted)) wanted += "As" + m.params.stream().map(p -> capital(p.vartype.toString().replaceAll("\\W", ""))).collect(Collectors.joining());
          taken.add(wanted);
          if (m.sym.isConstructor()) report.add("CONSTRUCTORS by hand: " + name);
          else { renamed.put(m.sym, wanted); report.add("overload " + name + " -> " + wanted); }
        }
      }
    });
  }

  static String capital(String s) { return Character.toUpperCase(s.charAt(0)) + s.substring(1); }

  // void f(a) { f(a, 1); } next to f(a, b)  =>  f(a, b = 1)
  static boolean foldDefault(JCMethodDecl m, List<JCMethodDecl> group) {
    if (m.body == null || m.body.stats.size() != 1) return false;
    JCTree only = m.body.stats.head;
    JCExpression expression = only instanceof JCReturn r ? r.expr : only instanceof JCExpressionStatement e ? e.expr : null;
    if (!(expression instanceof JCMethodInvocation call)) return false;
    if (!(TreeInfo.symbol(call.meth) instanceof MethodSymbol target) || target == m.sym) return false;
    if (group.stream().noneMatch(g -> g.sym == target) || call.args.size() <= m.params.size()) return false;
    if (!(call.meth instanceof JCIdent)) return false;
    Map<Integer, JCExpression> values = new HashMap<>();
    for (int i = 0; i < call.args.size(); i++) {
      JCExpression arg = call.args.get(i);
      if (i < m.params.size()) {
        if (!(arg instanceof JCIdent id && id.sym == m.params.get(i).sym)) return false;
      } else {
        boolean[] usesParam = {false};
        new TreeScanner() { @Override public void visitIdent(JCIdent id) { if (m.params.stream().anyMatch(p -> p.sym == id.sym)) usesParam[0] = true; } }.scan(arg);
        if (usesParam[0]) return false;
        values.put(i, arg);
      }
    }
    foldedInto.put(m.sym, target);
    values.forEach((i, v) -> defaults.computeIfAbsent(target, k -> new HashMap<>()).putIfAbsent(i, v));
    return true;
  }

  static boolean ownsOrInherits(ClassSymbol c, Symbol member) {
    return member.owner instanceof ClassSymbol owner && c.isSubClass(owner, types);
  }

  static boolean isHoisted(ClassSymbol c) { return !c.name.isEmpty() && c.owner instanceof ClassSymbol && classDecls.containsKey(c); }

  static void outerNeeds() {
    boolean changed = true;
    while (changed) {
      changed = false;
      for (JCClassDecl c : classDecls.values()) {
        if (!isHoisted(c.sym) || c.sym.owner == sketch || c.sym.isStatic() || needsOuter.contains(c.sym)) continue;
        boolean[] found = {false};
        new TreeScanner() {
          void check(Symbol s) {
            if (s == null || s.isStatic() || s.isConstructor() || !(s instanceof VarSymbol || s instanceof MethodSymbol) || !(s.owner instanceof ClassSymbol)) return;
            for (Symbol e = c.sym.owner; e instanceof ClassSymbol enclosing && e != sketch; e = e.owner) {
              if (ownsOrInherits(enclosing, s) && !ownsOrInherits(c.sym, s)) found[0] = true;
            }
          }
          @Override public void visitIdent(JCIdent id) { if (!id.name.contentEquals("this") && !id.name.contentEquals("super")) check(id.sym); }
          @Override public void visitSelect(JCFieldAccess f) {
            if (f.name.contentEquals("this") && f.selected.type.tsym != sketch && f.selected.type.tsym != c.sym) found[0] = true;
            super.visitSelect(f);
          }
          @Override public void visitNewClass(JCNewClass n) {
            if (n.type.tsym instanceof ClassSymbol made && needsOuter.contains(made) && made.owner != c.sym) found[0] = true;
            super.visitNewClass(n);
          }
        }.scan(c.defs);
        if (types.supertype(c.sym.type).tsym instanceof ClassSymbol up && needsOuter.contains(up)) found[0] = true;
        if (found[0]) { needsOuter.add(c.sym); changed = true; }
      }
    }
  }

  // ── Writing one module ────────────────────────────────────────────────────
  static class Emitter {
    final Module module;
    StringBuilder out = new StringBuilder();
    final Deque<ClassSymbol> classes = new ArrayDeque<>();
    final Set<Integer> usedComments = new HashSet<>();
    final List<JCClassDecl> hoisted = new ArrayList<>();
    final Map<VarSymbol, String> locals = new HashMap<>();
    boolean selfNeeded;
    String selfName = "this";

    Emitter(Module module) { this.module = module; }

    void run() throws Exception {
      for (JCTree member : module.members) {
        commentsBefore(module.from, start(member));
        topLevel(member);
        commentAfter(endOf(member));
      }
      commentsBefore(module.from, module.to);
      StringBuilder head = new StringBuilder();
      String here = module.path;
      module.imports.remove(here);
      if (java.util.regex.Pattern.compile("(?<![\\w.])app\\.").matcher(out).find()) module.use("src/core/app", "app");
      module.imports.forEach((path, names) -> head.append("import { ").append(String.join(", ", names)).append(" } from '").append(relative(here, path)).append("';\n"));
      Path file = outFolder.resolve(module.path + ".ts");
      Files.createDirectories(file.getParent());
      Files.writeString(file, head + "\n" + out);
    }

    static String relative(String from, String to) {
      String path = Path.of(from).getParent().relativize(Path.of(to)).toString();
      return path.startsWith(".") ? path : "./" + path;
    }

    void topLevel(JCTree member) {
      if (member instanceof JCVariableDecl v) {
        boolean constant = !writers.containsKey(v.sym);
        out.append("export ").append(constant && v.init != null ? "const " : "let ").append(nameOf(v.sym));
        if (v.init == null || needsType(v)) out.append(": ").append(type(v.vartype.type));
        out.append(" = ").append(v.init == null ? zero(v.type) : value(v.init, v.type)).append(";\n");
        Set<Module> who = writers.getOrDefault(v.sym, Set.of());
        if (who.stream().anyMatch(m -> m != module)) {
          String setter = "set" + capital(nameOf(v.sym));
          out.append("export function ").append(setter).append("(value: ").append(type(v.type)).append(") { ").append(nameOf(v.sym)).append(" = value; }\n");
        }
      } else if (member instanceof JCMethodDecl m) {
        if (foldedInto.containsKey(m.sym) || m.sym.isConstructor()) return;
        out.append("export function ");
        method(m, false);
      } else if (member instanceof JCClassDecl c) {
        classDecl(c);
      }
    }

    boolean needsType(JCVariableDecl v) {
      return !(v.type.isPrimitive() && v.init != null) && !(v.init instanceof JCNewClass n && n.type.getTypeArguments().isEmpty()) && !(v.type.tsym.name.contentEquals("String") && v.init instanceof JCLiteral l && l.value != null);
    }

    // ── Comments ──
    void commentsBefore(int from, int to) {
      for (int i = firstComment(from); i < comments.size() && comments.get(i)[1] <= to; i++) {
        if (!usedComments.add(i)) continue;
        int[] c = comments.get(i);
        boolean gap = blankLineBefore(c[0]);
        if (gap && out.length() > 1 && out.charAt(out.length() - 1) == '\n' && out.charAt(out.length() - 2) != '\n') out.append('\n');
        if (out.length() > 0 && out.charAt(out.length() - 1) != '\n') out.append('\n');
        out.append(tidy(source.substring(c[0], c[1]))).append('\n');
      }
      if (blankLineBefore(to) && out.length() > 1 && out.charAt(out.length() - 1) == '\n' && out.charAt(out.length() - 2) != '\n') out.append('\n');
    }

    String tidy(String comment) { return comment.stripTrailing(); }

    boolean blankLineBefore(int at) {
      int breaks = 0;
      for (int i = at - 1; i >= 0 && Character.isWhitespace(source.charAt(i)); i--) if (source.charAt(i) == '\n') breaks++;
      return breaks >= 2;
    }

    int firstComment(int from) {
      int low = 0, high = comments.size();
      while (low < high) { int mid = (low + high) / 2; if (comments.get(mid)[0] < from) low = mid + 1; else high = mid; }
      return low;
    }

    void commentAfter(int end) {
      int i = firstComment(end);
      if (i >= comments.size() || usedComments.contains(i)) return;
      int[] c = comments.get(i);
      if (source.substring(end, c[0]).contains("\n") || !source.substring(end, c[0]).replaceAll("[;,)\\s]", "").isEmpty()) return;
      usedComments.add(i);
      while (out.length() > 0 && out.charAt(out.length() - 1) == '\n') out.setLength(out.length() - 1);
      out.append(' ').append(tidy(source.substring(c[0], c[1]))).append('\n');
    }

    // ── Classes ──
    void classDecl(JCClassDecl c) {
      if (functionTypes.contains(c.sym)) {
        MethodSymbol only = (MethodSymbol) types.findDescriptorSymbol(c.sym);
        out.append("export type ").append(className(c.sym)).append(" = (").append(methodDecls.get(only).params.stream().map(p -> safe(p.name.toString()) + ": " + type(p.type)).collect(Collectors.joining(", ")))
            .append(") => ").append(type(only.getReturnType())).append(";\n");
        return;
      }
      if (c.sym.getKind() == ElementKind.ENUM) {
        out.append("export enum ").append(className(c.sym)).append(" { ");
        for (JCTree d : c.defs) if (d instanceof JCVariableDecl v && (v.mods.flags & Flags.ENUM) != 0) out.append(v.name).append(" = '").append(v.name).append("', ");
        out.append("}\n");
        return;
      }
      List<JCClassDecl> before = new ArrayList<>(hoisted);
      hoisted.clear();
      out.append("export ");
      classBody(c, className(c.sym));
      List<JCClassDecl> inner = new ArrayList<>(hoisted);
      hoisted.clear();
      // Parents first: a class must exist before another extends it.
      inner.sort(Comparator.comparingInt(PdeToTs.Emitter::depth));
      for (JCClassDecl i : inner) {
        out.append('\n');
        // Kept with the class it came from, comment included.
        commentsBefore(i.pos - 1, i.pos);
        Deque<ClassSymbol> saved = new ArrayDeque<>(classes);
        classes.clear();
        for (Symbol s = i.sym.owner; s instanceof ClassSymbol e && e != sketch; s = s.owner) classes.addLast(e);
        classDecl(i);
        classes.clear();
        classes.addAll(saved);
      }
      hoisted.addAll(before);
    }

    static int depth(JCClassDecl c) {
      int depth = 0;
      for (Type t = types.supertype(c.sym.type); t != null && t.tsym instanceof ClassSymbol s && classDecls.containsKey(s); t = types.supertype(t)) depth++;
      return depth;
    }

    void classBody(JCClassDecl c, String name) {
      boolean isAbstract = (c.sym.flags() & (Flags.ABSTRACT | Flags.INTERFACE)) != 0;
      if (isAbstract && !name.isEmpty()) out.append("abstract ");
      out.append("class ").append(name);
      if (c.typarams.nonEmpty()) out.append("<").append(c.typarams.stream().map(t -> t.name.toString()).collect(Collectors.joining(", "))).append(">");
      Type up = types.supertype(c.sym.type);
      boolean hasParent = !c.sym.isInterface() && up.tsym != null && !up.tsym.getQualifiedName().contentEquals("java.lang.Object");
      List<Type> interfaces = new ArrayList<>(types.interfaces(c.sym.type));
      // Interfaces are abstract classes here, because theirs have default methods.
      Type parent = hasParent ? up : null;
      if (parent == null) for (Type i : interfaces) if (classDecls.containsKey(i.tsym)) { parent = i; interfaces.remove(i); break; }
      if (parent != null) out.append(" extends ").append(type(parent));
      List<Type> own = interfaces.stream().filter(i -> classDecls.containsKey(i.tsym)).toList();
      if (!own.isEmpty()) out.append(" implements ").append(own.stream().map(this::type).collect(Collectors.joining(", ")));
      out.append(" {\n");
      classes.push(c.sym);
      String savedSelf = selfName;
      boolean savedNeeded = selfNeeded;
      selfName = "this";
      selfNeeded = false;
      List<JCMethodDecl> constructors = c.defs.stream().filter(d -> d instanceof JCMethodDecl m && m.sym.isConstructor() && !foldedInto.containsKey(m.sym)).map(d -> (JCMethodDecl) d).toList();
      boolean written = constructors.stream().anyMatch(m -> (m.mods.flags & Flags.GENERATEDCONSTR) == 0);
      int from = c.pos;
      boolean outer = needsOuter.contains(c.sym);
      boolean parentOuter = parent != null && parent.tsym instanceof ClassSymbol p && needsOuter.contains(p);
      if (!written && outer && !parentOuter) {
        out.append("constructor(readonly outer: ").append(className((ClassSymbol) c.sym.owner)).append(") {").append(parent != null ? " super(); " : "").append("}\n");
      }
      for (JCTree member : c.defs) {
        if (member instanceof JCMethodDecl m && (m.mods.flags & Flags.GENERATEDCONSTR) != 0) continue;
        if (member instanceof JCClassDecl i) {
          int before = out.length();
          commentsBefore(from, start(member));
          String comment = out.substring(before);
          out.setLength(before);
          leading.put(i, comment);
          hoisted.add(i);
          consumeInside(member);
          continue;
        }
        commentsBefore(from, start(member));
        if (member instanceof JCVariableDecl v) field(v, c);
        else if (member instanceof JCMethodDecl m) {
          if (foldedInto.containsKey(m.sym)) continue;
          if (m.sym.isConstructor()) constructor(m, parent != null, outer, parentOuter, c);
          else {
            if (m.sym.isStatic()) out.append("static ");
            if (m.body == null) out.append("abstract ");
            method(m, true);
          }
        } else if (member instanceof JCBlock b) {
          out.append(b.isStatic() ? "static " : "private readonly initialised = (() => ");
          block(b);
          out.append(b.isStatic() ? "\n" : ")();\n");
        }
        commentAfter(endOf(member));
      }
      commentsBefore(from, TreeInfo.endPos(c));
      out.append("}\n");
      classes.pop();
      selfName = savedSelf;
      selfNeeded = savedNeeded;
    }

    final Map<JCClassDecl, String> leading = new HashMap<>();
    void consumeInside(JCTree member) { /* inner comments are written with the hoisted class */ }

    void field(JCVariableDecl v, JCClassDecl c) {
      if (v.sym.isStatic()) out.append("static ");
      if ((v.mods.flags & Flags.FINAL) != 0 && v.init != null) out.append("readonly ");
      out.append(nameOf(v.sym));
      String zero = zero(v.type);
      if (v.init == null) {
        if (zero.equals("null")) out.append("!: ").append(type(v.type)).append(";\n");
        else out.append(v.type.isPrimitive() ? "" : ": " + type(v.type)).append(" = ").append(zero).append(";\n");
        return;
      }
      if (needsType(v)) out.append(": ").append(type(v.type));
      boolean saved = selfNeeded;
      selfNeeded = false;
      String value = value(v.init, v.type);
      if (selfNeeded) value = "((self) => " + value + ")(this)";
      selfNeeded = saved;
      out.append(" = ").append(value).append(";\n");
    }

    void constructor(JCMethodDecl m, boolean hasParent, boolean outer, boolean parentOuter, JCClassDecl c) {
      out.append("constructor(");
      List<String> params = new ArrayList<>();
      if (outer) params.add((parentOuter ? "" : "readonly ") + "outer: " + className((ClassSymbol) c.sym.owner));
      params.addAll(params(m));
      out.append(String.join(", ", params)).append(") ");
      boolean callsSuper = m.body.stats.nonEmpty() && TreeInfo.isSelfCall(m.body.stats.head) && source.startsWith("super", start(m.body.stats.head));
      withSelf(m.body, hasParent && !callsSuper ? (parentOuter ? "super(outer);\n" : "super();\n") : "");
      out.append('\n');
    }

    List<String> params(JCMethodDecl m) {
      Map<Integer, JCExpression> values = defaults.getOrDefault(m.sym, Map.of());
      List<String> list = new ArrayList<>();
      for (int i = 0; i < m.params.size(); i++) {
        JCVariableDecl p = m.params.get(i);
        boolean rest = (m.sym.flags() & Flags.VARARGS) != 0 && i == m.params.size() - 1;
        String kind = rest ? type(((Type.ArrayType) p.type).elemtype) + "[]" : type(p.type);
        list.add((rest ? "..." : "") + local(p.sym) + ": " + kind + (values.containsKey(i) ? " = " + value(values.get(i), p.type) : ""));
      }
      return list;
    }

    void method(JCMethodDecl m, boolean inClass) {
      out.append(nameOf(m.sym));
      if (m.typarams.nonEmpty()) out.append("<").append(m.typarams.stream().map(t -> t.name.toString()).collect(Collectors.joining(", "))).append(">");
      out.append("(").append(String.join(", ", params(m))).append("): ").append(type(m.sym.getReturnType()));
      if (m.body == null) { out.append(";\n"); return; }
      out.append(' ');
      withSelf(m.body, "");
      out.append('\n');
    }

    // An anonymous class cannot see the `this` around it; it gets `self`.
    void withSelf(JCBlock body, String first) {
      boolean saved = selfNeeded;
      selfNeeded = false;
      StringBuilder before = out;
      out = new StringBuilder();
      statements(body);
      String text = out.toString();
      out = before;
      out.append("{\n");
      boolean superFirst = text.stripLeading().startsWith("super(");
      if (selfNeeded && superFirst) {
        int end = text.indexOf(";\n") + 2;
        out.append(text, 0, end).append("const self = this;\n").append(text.substring(end));
      } else out.append(first).append(selfNeeded ? "const self = this;\n" : "").append(text);
      out.append("}");
      selfNeeded = saved;
    }

    // ── Statements ──
    void block(JCBlock b) { out.append("{\n"); statements(b); out.append("}"); }

    void statements(JCBlock b) {
      int from = b.pos;
      for (JCStatement s : b.stats) {
        if (s instanceof JCExpressionStatement e && e.expr instanceof JCMethodInvocation call && call.meth instanceof JCIdent id && id.name.contentEquals("super")
            && !source.startsWith("super", start(s))) continue; // javac's own super()
        commentsBefore(from, start(s));
        statement(s);
        if (out.length() > 0 && out.charAt(out.length() - 1) != '\n') out.append('\n');
        commentAfter(endOf(s));
      }
      commentsBefore(from, TreeInfo.endPos(b));
    }

    // javac only keeps end positions of blocks: find the end of a simple statement.
    int endOf(JCTree s) {
      int at = Math.max(start(s), lastPosition(s));
      boolean endsInSemicolon = s instanceof JCVariableDecl || s instanceof JCExpressionStatement || s instanceof JCReturn || s instanceof JCThrow;
      if (!endsInSemicolon && source.charAt(at) == '}') return at + 1;
      int end = source.indexOf(';', at);
      return end < 0 ? at : end + 1;
    }

    int lastPosition(JCTree tree) {
      int[] last = {start(tree)};
      new TreeScanner() {
        @Override public void scan(JCTree t) {
          if (t == null) return;
          last[0] = Math.max(last[0], Math.max(t.pos, TreeInfo.endPos(t)));
          if (t instanceof JCLiteral l && l.pos >= 0 && (source.charAt(l.pos) == '"' || source.charAt(l.pos) == '\'')) {
            char quote = source.charAt(l.pos);
            int i = l.pos + 1;
            while (source.charAt(i) != quote) i += source.charAt(i) == '\\' ? 2 : 1;
            last[0] = Math.max(last[0], i);
          }
          super.scan(t);
        }
      }.scan(tree);
      return last[0];
    }

    void body(JCStatement s) {
      if (s instanceof JCBlock b) block(b);
      else if (s instanceof JCSkip) out.append("{}");
      else statement(s);
    }

    void statement(JCStatement s) {
      switch (s) {
        case JCBlock b -> block(b);
        case JCVariableDecl v -> out.append(declaration(v)).append(";");
        case JCExpressionStatement e -> out.append(expressionStatement(e.expr)).append(";");
        case JCIf i -> {
          out.append("if (").append(expr(TreeInfo.skipParens(i.cond))).append(") ");
          body(i.thenpart);
          if (i.elsepart != null) { out.append(i.thenpart instanceof JCBlock ? " else " : "\nelse "); body(i.elsepart); }
        }
        case JCForLoop f -> {
          out.append("for (");
          if (f.init.nonEmpty() && f.init.head instanceof JCVariableDecl) {
            out.append(isReassigned(f, ((JCVariableDecl) f.init.head).sym) ? "let " : "const ");
            out.append(f.init.stream().map(i -> declarator((JCVariableDecl) i)).collect(Collectors.joining(", ")));
          } else out.append(f.init.stream().map(i -> expr(((JCExpressionStatement) i).expr)).collect(Collectors.joining(", ")));
          out.append("; ").append(f.cond == null ? "" : expr(f.cond)).append("; ");
          out.append(f.step.stream().map(i -> expressionStatement(i.expr)).collect(Collectors.joining(", "))).append(") ");
          body(f.body);
        }
        case JCEnhancedForLoop f -> {
          out.append("for (").append(isReassigned(f.body, f.var.sym) ? "let " : "const ").append(local(f.var.sym)).append(" of ").append(iterable(f.expr)).append(") ");
          body(f.body);
        }
        case JCWhileLoop w -> { out.append("while (").append(expr(TreeInfo.skipParens(w.cond))).append(") "); body(w.body); }
        case JCDoWhileLoop d -> { out.append("do "); body(d.body); out.append(" while (").append(expr(TreeInfo.skipParens(d.cond))).append(");"); }
        case JCReturn r -> out.append(r.expr == null ? "return;" : "return " + value(r.expr, null) + ";");
        case JCBreak b -> out.append(b.label == null ? "break;" : "break " + b.label + ";");
        case JCContinue c -> out.append(c.label == null ? "continue;" : "continue " + c.label + ";");
        case JCLabeledStatement l -> { out.append(l.label).append(": "); statement(l.body); }
        case JCThrow t -> out.append("throw ").append(expr(t.expr)).append(";");
        case JCSynchronized y -> block(y.body);
        case JCSkip k -> { }
        case JCSwitch w -> switchStatement(w);
        case JCTry t -> tryStatement(t);
        case JCClassDecl c -> { classBody(c, c.name.toString()); }
        default -> { report.add("TODO statement " + s.getKind() + " in " + module.pde); out.append("/* TODO ").append(s.getKind()).append(" */"); }
      }
    }

    String iterable(JCExpression e) {
      return expr(e);
    }

    void switchStatement(JCSwitch w) {
      out.append("switch (").append(expr(TreeInfo.skipParens(w.selector))).append(") {\n");
      int from = w.pos;
      for (JCCase c : w.cases) {
        commentsBefore(from, start(c));
        if (c.labels.stream().anyMatch(l -> l instanceof JCDefaultCaseLabel)) out.append("default:");
        for (JCCaseLabel l : c.labels) if (l instanceof JCConstantCaseLabel k) out.append("case ").append(caseLabel(k.expr, w)).append(": ");
        boolean arrow = c.caseKind == CaseTree.CaseKind.RULE;
        boolean braces = arrow || c.stats.stream().anyMatch(x -> x instanceof JCVariableDecl);
        out.append(braces ? " {\n" : "\n");
        for (JCStatement s : c.stats) {
          if (arrow && s instanceof JCBreak) continue;
          commentsBefore(from, start(s));
          statement(s);
          out.append('\n');
          commentAfter(endOf(s));
        }
        if (arrow) out.append("break;\n");
        if (braces) out.append("}\n");
      }
      out.append("}");
    }

    String caseLabel(JCExpression e, JCSwitch w) {
      if (w.selector.type.tsym.getKind() == ElementKind.ENUM) { return type(TreeInfo.skipParens(w.selector).type) + "." + e; }
      return expr(e);
    }

    void tryStatement(JCTry t) {
      for (JCTree r : t.resources) { report.add("TODO try-with-resources in " + module.pde); }
      out.append("try ");
      block(t.body);
      if (t.catchers.nonEmpty()) {
        JCCatch only = t.catchers.last();
        if (t.catchers.size() > 1) report.add("several catch blocks, last one kept: " + module.pde);
        out.append(" catch (").append(local(only.param.sym)).append(") ");
        block(only.body);
      }
      if (t.finalizer != null) { out.append(" finally "); block(t.finalizer); }
    }

    boolean isReassigned(JCTree scope, Symbol s) {
      boolean[] yes = {false};
      new TreeScanner() {
        @Override public void visitAssign(JCAssign a) { if (TreeInfo.symbol(a.lhs) == s && a.lhs instanceof JCIdent) yes[0] = true; super.visitAssign(a); }
        @Override public void visitAssignop(JCAssignOp a) { if (TreeInfo.symbol(a.lhs) == s && a.lhs instanceof JCIdent) yes[0] = true; super.visitAssignop(a); }
        @Override public void visitUnary(JCUnary u) { if (u.getKind().name().contains("CREMENT") && u.arg instanceof JCIdent && TreeInfo.symbol(u.arg) == s) yes[0] = true; super.visitUnary(u); }
      }.scan(scope);
      return yes[0];
    }

    String declaration(JCVariableDecl v) {
      boolean fixed = v.init != null && (v.sym.flags() & (Flags.FINAL | Flags.EFFECTIVELY_FINAL)) != 0;
      return (fixed ? "const " : "let ") + declarator(v);
    }

    String declarator(JCVariableDecl v) {
      String name = local(v.sym);
      if (v.init == null) return name + ": " + type(v.type);
      boolean lambda = v.init instanceof JCLambda;
      boolean bare = v.init instanceof JCLiteral l && l.value == null || v.init instanceof JCNewArray || v.init instanceof JCNewClass n && n.type.getTypeArguments().nonEmpty() || lambda;
      return name + (bare ? ": " + type(v.type) : "") + " = " + value(v.init, v.type);
    }

    // ── Expressions ──
    static Type plain(Type t) { return t == null ? null : types.unboxedTypeOrType(t); }
    static boolean isInteger(Type t) { return switch (plain(t).getTag()) { case INT, LONG, SHORT, BYTE, CHAR -> true; default -> false; }; }
    static boolean isChar(Type t) { return plain(t).getTag() == TypeTag.CHAR; }
    static boolean isReal(Type t) { return switch (plain(t).getTag()) { case FLOAT, DOUBLE -> true; default -> false; }; }
    static boolean isNumber(Type t) { return isInteger(t) || isReal(t); }
    static boolean isString(Type t) { return t.tsym != null && t.tsym.getQualifiedName().contentEquals("java.lang.String"); }

    // An expression that lands in a place of a given type (char next to number).
    String value(JCExpression e, Type wanted) {
      if (wanted != null && e.type != null && isNumber(wanted) && !isChar(wanted) && isChar(e.type)) return code(e);
      if (e instanceof JCNewArray a && a.elemtype == null) return arrayLiteral(a, wanted != null ? wanted : a.type);
      if (wanted != null && isChar(wanted) && !isChar(e.type) && isInteger(e.type)) return "String.fromCharCode(" + expr(e) + ")";
      return expr(e);
    }

    // The number of a character.
    String code(JCExpression e) {
      if (!isChar(e.type)) return expr(e);
      return atom(e) + ".charCodeAt(0)";
    }

    String atom(JCExpression e) {
      String text = expr(e);
      return e instanceof JCBinary || e instanceof JCConditional || e instanceof JCUnary || e instanceof JCAssign || e instanceof JCLambda || e instanceof JCInstanceOf || text.startsWith("new ") && !text.endsWith(")")
          ? "(" + text + ")" : text;
    }

    String expressionStatement(JCExpression e) { return expr(e); }

    String lib(String name) { module.use("src/processing/index", name); return name; }
    String compat(String name) { module.use("src/processing/java", name); return name; }

    // Remembered, because chained calls ask for the same part several times.
    final Map<JCTree, String> known = new IdentityHashMap<>();
    final Set<JCTree> knownToNeedSelf = Collections.newSetFromMap(new IdentityHashMap<>());

    String expr(JCExpression e) {
      String text = known.get(e);
      if (text == null) {
        boolean saved = selfNeeded;
        selfNeeded = false;
        text = translate(e);
        known.put(e, text);
        if (selfNeeded) knownToNeedSelf.add(e);
        selfNeeded = saved;
      }
      if (knownToNeedSelf.contains(e)) selfNeeded = true;
      return text;
    }

    String translate(JCExpression e) {
      return switch (e) {
        case JCParens p -> "(" + expr(p.expr) + ")";
        case JCLiteral l -> literal(l);
        case JCIdent i -> ident(i);
        case JCFieldAccess f -> select(f);
        case JCMethodInvocation c -> call(c);
        case JCNewClass n -> newClass(n);
        case JCNewArray a -> newArray(a);
        case JCArrayAccess a -> atom(a.indexed) + "[" + code(a.index) + "]";
        case JCAssign a -> expr(a.lhs).startsWith("app.") || !isForeign(a.lhs) ? target(a.lhs) + " = " + value(a.rhs, a.lhs.type) : setter(a.lhs, value(a.rhs, a.lhs.type));
        case JCAssignOp a -> assignOp(a);
        case JCUnary u -> unary(u);
        case JCBinary b -> binary(b);
        case JCConditional c -> expr(c.cond) + " ? " + value(c.truepart, c.type) + " : " + value(c.falsepart, c.type);
        case JCTypeCast t -> cast(t);
        case JCInstanceOf i -> atom(i.expr) + " instanceof " + type(i.pattern.type);
        case JCLambda l -> lambda(l);
        case JCMemberReference r -> memberReference(r);
        default -> { report.add("TODO expression " + e.getKind() + " in " + module.pde); yield "/* TODO " + e.getKind() + " */"; }
      };
    }

    // A sketch variable of another module, which an import cannot assign.
    boolean isForeign(JCExpression e) {
      Symbol s = TreeInfo.symbol(e);
      return s instanceof VarSymbol && s.owner == sketch && moduleOf.get(s) != module && !moduleOf.get(s).path.equals("-");
    }

    String target(JCExpression e) { return expr(e); }

    String setter(JCExpression lhs, String value) {
      Symbol s = TreeInfo.symbol(lhs);
      String name = "set" + capital(nameOf(s));
      module.use(moduleOf.get(s).path, name);
      return name + "(" + value + ")";
    }

    String literal(JCLiteral l) {
      if (l.value == null) return "null";
      if (l.typetag == TypeTag.BOOLEAN) return l.getValue().toString();
      int at = l.pos;
      char first = source.charAt(at);
      // The value, not the source text: javac has already joined "a" + "b" into one literal.
      if (first == '"') return quoted((String) l.value);
      if (first == '\'') {
        int end = at + 1;
        while (source.charAt(end) != first) end += source.charAt(end) == '\\' ? 2 : 1;
        return source.substring(at, end + 1);
      }
      if (first == '-') return "-" + number(at + 1, l);
      return number(at, l);
    }

    static String quoted(String value) {
      StringBuilder text = new StringBuilder("\"");
      for (char c : value.toCharArray()) {
        if (c == '"' || c == '\\') text.append('\\').append(c);
        else if (c == '\n') text.append("\\n");
        else if (c < ' ') text.append(String.format("\\u%04x", (int) c));
        else text.append(c);
      }
      return text.append('"').toString();
    }

    String number(int at, JCLiteral l) {
      while (Character.isWhitespace(source.charAt(at))) at++;
      int end = at;
      boolean hex = source.startsWith("0x", at) || source.startsWith("0X", at);
      while (end < source.length() && (Character.isLetterOrDigit(source.charAt(end)) || source.charAt(end) == '.' || source.charAt(end) == '_'
          || !hex && (source.charAt(end) == '-' || source.charAt(end) == '+') && Character.toLowerCase(source.charAt(end - 1)) == 'e')) end++;
      String text = source.substring(at, end);
      text = text.replaceAll(hex ? "[lL]$" : "[fFdDlL]$", "").replaceAll("^0+(?=\\d)", "").replaceAll("\\.$", "");
      if (hex && l.typetag == TypeTag.INT && ((Number) l.value).intValue() < 0) return text + " | 0";
      return text;
    }

    String nameOf(Symbol s) {
      if (s instanceof MethodSymbol m) {
        MethodSymbol t = foldedInto.getOrDefault(m, m);
        MethodSymbol root = rootOf(t);
        root = foldedInto.getOrDefault(root, root);
        return renamed.getOrDefault(root, root.name.toString());
      }
      return renamed.getOrDefault(s, safe(s.name.toString()));
    }

    String safe(String name) { return RESERVED.contains(name) ? name + "_" : name; }

    String local(VarSymbol s) {
      return locals.computeIfAbsent(s, k -> {
        String name = safe(k.name.toString());
        // A local called like a function that is called here would hide it.
        return module.calledNames.contains(name) || usesConstant(name) ? name + "Value" : name;
      });
    }

    boolean usesConstant(String name) { return name.equals("int") || name.equals("str"); }

    String className(ClassSymbol c) {
      String name = c.name.toString();
      if (c.owner == sketch || !(c.owner instanceof ClassSymbol)) return name;
      Module home = moduleOf.get(c);
      long same = classDecls.keySet().stream().filter(o -> o.name == c.name && moduleOf.get(o) == home && !o.name.isEmpty()).count();
      return same > 1 ? c.owner.name + name : name;
    }

    // The path from here to an enclosing object that has this member.
    String owner(Symbol member) {
      if (member.isStatic()) return type(((ClassSymbol) member.owner).type);
      String path = selfName;
      Iterator<ClassSymbol> up = classes.iterator();
      boolean first = true;
      while (up.hasNext()) {
        ClassSymbol c = up.next();
        if (ownsOrInherits(c, member)) return path;
        if (c.name.isEmpty()) { path = "self"; selfNeeded = true; selfOfOuter = true; }
        else if (needsOuter.contains(c)) path += ".outer";
        first = false;
      }
      return path;
    }
    boolean selfOfOuter;

    String ident(JCIdent i) {
      Symbol s = i.sym;
      String name = i.name.toString();
      if (name.equals("this") || name.equals("super")) return i.type.tsym == sketch ? "app" : name;
      if (s instanceof ClassSymbol c) return type(c.type);
      if (s instanceof VarSymbol v) {
        if (!(v.owner instanceof ClassSymbol)) return local(v);
        if (v.owner == sketch) return sketchVariable(v);
        if (isSketchMember(v)) {
          // A sketch class and PApplet can both have it (width): javac chose this one.
          return v.isStatic() || (v.flags() & Flags.FINAL) != 0 ? lib(name) : "app." + name;
        }
        if (!classDecls.containsKey(v.owner)) return v.isStatic() ? v.owner.name + "." + name : "this." + name;
        return owner(v) + "." + nameOf(v);
      }
      return name;
    }

    String sketchVariable(Symbol v) {
      Module home = moduleOf.get(v);
      String name = nameOf(v);
      if (home.path.equals("-")) return "app." + name;
      if (home != module) module.use(home.path, name);
      return name;
    }

    String select(JCFieldAccess f) {
      String name = f.name.toString();
      if (f.sym instanceof ClassSymbol c) return type(c.type);
      if (name.equals("this")) {
        if (f.selected.type.tsym == sketch) return "app";
        String path = "this";
        for (ClassSymbol c : classes) {
          if (c == f.selected.type.tsym) return path;
          if (c.name.isEmpty()) { path = "self"; selfNeeded = true; } else path += ".outer";
        }
        return path;
      }
      if (name.equals("length") && f.selected.type instanceof Type.ArrayType) return atom(f.selected) + ".length";
      if (f.sym instanceof VarSymbol v && v.isStatic()) {
        String owner = v.owner.getQualifiedName().toString();
        if (owner.startsWith("processing.")) return lib(name);
        switch (owner + "." + name) {
          case "java.lang.Float.MAX_VALUE", "java.lang.Double.MAX_VALUE": return "Number.MAX_VALUE";
          case "java.lang.Float.NaN", "java.lang.Double.NaN": return "NaN";
          case "java.lang.Float.POSITIVE_INFINITY", "java.lang.Double.POSITIVE_INFINITY": return "Infinity";
          case "java.lang.Float.NEGATIVE_INFINITY", "java.lang.Double.NEGATIVE_INFINITY": return "-Infinity";
          case "java.lang.Integer.MAX_VALUE": return "0x7fffffff";
          case "java.lang.Integer.MIN_VALUE": return "-0x80000000";
          case "java.lang.Long.MAX_VALUE": return "Number.MAX_SAFE_INTEGER";
          case "java.lang.Long.MIN_VALUE": return "Number.MIN_SAFE_INTEGER";
          case "java.lang.Math.PI": return "Math.PI";
          case "java.lang.Math.E": return "Math.E";
          default: return type(v.owner.type) + "." + nameOf(v);
        }
      }
      if (f.selected.type != null && f.selected.type.tsym == sketch && f.sym instanceof VarSymbol v) return v.owner == sketch ? sketchVariable(v) : "app." + name;
      return atom(f.selected) + "." + (f.sym == null ? name : nameOf(f.sym));
    }

    String args(List<JCExpression> args, Symbol method) {
      List<String> texts = new ArrayList<>();
      com.sun.tools.javac.util.List<Type> params = method instanceof MethodSymbol m ? m.type.getParameterTypes() : null;
      boolean varargs = method != null && (method.flags() & Flags.VARARGS) != 0;
      for (int i = 0; i < args.size(); i++) {
        Type wanted = params == null || params.isEmpty() ? null : params.get(Math.min(i, params.size() - 1));
        JCExpression arg = args.get(i);
        if (varargs && i >= params.size() - 1 && wanted instanceof Type.ArrayType a) {
          if (args.size() == params.size() && types.isAssignable(arg.type, wanted)) { texts.add("..." + expr(arg)); continue; }
          wanted = a.elemtype;
        }
        texts.add(value(arg, wanted));
      }
      return String.join(", ", texts);
    }

    String call(JCMethodInvocation c) {
      Symbol s = TreeInfo.symbol(c.meth);
      if (c.meth instanceof JCIdent id) {
        String name = id.name.toString();
        if (name.equals("super") || name.equals("this")) {
          String args = args(c.args, s);
          if (s.owner instanceof ClassSymbol o && needsOuter.contains(o)) args = args.isEmpty() ? "outer" : "outer, " + args;
          if (name.equals("this")) report.add("CONSTRUCTOR this(...) by hand: " + module.pde);
          return name + "(" + args + ")";
        }
        if (s.owner == sketch) {
          Module home = moduleOf.get(s);
          if (home == null || home.path.equals("-")) return "app." + nameOf(s) + "(" + args(c.args, s) + ")";
          if (home != module) module.use(home.path, nameOf(s));
          return nameOf(s) + "(" + args(c.args, s) + ")";
        }
        if (isSketchMember(s)) return processingCall(name, c, s);
        return owner(s) + "." + nameOf(s) + "(" + args(c.args, s) + ")";
      }
      JCFieldAccess f = (JCFieldAccess) c.meth;
      String name = f.name.toString();
      ClassSymbol owner = (ClassSymbol) s.owner;
      String ownerName = owner.getQualifiedName().toString();
      if (f.selected instanceof JCIdent sup && sup.name.contentEquals("super")) return "super." + nameOf(s) + "(" + args(c.args, s) + ")";
      if (functionTypes.contains(owner) || isJavaFunction(owner)) return atom(f.selected) + "(" + args(c.args, s) + ")";
      if (s.isStatic() && ownerName.startsWith("processing.core.PApplet")) return processingCall(name, c, s);
      if (f.selected.type != null && f.selected.type.tsym == sketch) return isSketchMember(s) && s.owner != sketch ? processingCall(name, c, s)
          : (moduleOf.get(s) == null || moduleOf.get(s).path.equals("-") ? "app." : "") + useSketch(s) + "(" + args(c.args, s) + ")";
      if (ownerName.startsWith("java.")) {
        String translated = javaCall(f, name, c, s, ownerName);
        if (translated != null) return translated;
        report.add("java call kept: " + ownerName + "." + name + " in " + module.pde);
      }
      if (ownerName.startsWith("processing.data.") && ownerName.matches(".*(FloatList|IntList|StringList)")) {
        String translated = listCall(f, name, c, s);
        if (translated != null) return translated;
      }
      return atom(f.selected) + "." + nameOf(s) + "(" + args(c.args, s) + ")";
    }

    String useSketch(Symbol s) {
      Module home = moduleOf.get(s);
      if (home != null && home != module && !home.path.equals("-")) module.use(home.path, nameOf(s));
      return nameOf(s);
    }

    boolean isJavaFunction(ClassSymbol c) {
      String n = c.getQualifiedName().toString();
      return n.equals("java.lang.Runnable") || n.startsWith("java.util.function.") || n.equals("java.util.Comparator") || n.equals("java.util.concurrent.Callable");
    }

    static final Set<String> DRAWING = Arrays.stream(("fill noFill stroke noStroke strokeWeight strokeCap strokeJoin background rect ellipse circle line point triangle quad arc bezier curve box sphere "
        + "beginShape endShape vertex bezierVertex curveVertex quadraticVertex beginContour endContour pushMatrix popMatrix push pop pushStyle popStyle translate rotate rotateX rotateY rotateZ scale resetMatrix applyMatrix "
        + "text textSize textAlign textFont textWidth textAscent textDescent textLeading textMode image imageMode tint noTint rectMode ellipseMode shape shapeMode shader resetShader blendMode colorMode hint "
        + "lights noLights ambientLight directionalLight pointLight camera perspective ortho screenX screenY modelX modelY clear square sphereDetail bezierDetail texture textureMode textureWrap normal clip noClip smooth noSmooth "
        + "color red green blue alpha hue saturation brightness lerpColor filter copy loadPixels updatePixels get set").split(" ")).collect(Collectors.toSet());

    String processingCall(String name, JCMethodInvocation c, Symbol s) {
      String args = args(c.args, s);
      if (s.isStatic()) {
        if (name.equals("parseInt")) return isChar(c.args.head.type) ? code(c.args.head) : isInteger(c.args.head.type) ? atom(c.args.head) : lib("int") + "(" + args + ")";
        if (name.equals("parseFloat")) return isNumber(c.args.head.type) && !isChar(c.args.head.type) ? atom(c.args.head) : "parseFloat(" + args + ")";
        if (name.equals("str") && isReal(c.args.head.type)) return compat("floatText") + "(" + args + ")";
        if (name.equals("lerpColor") || name.equals("println") || name.equals("print")) { }
        return lib(name) + "(" + args + ")";
      }
      if (DRAWING.contains(name)) return "app.g." + name + "(" + args + ")";
      return "app." + name + "(" + args + ")";
    }

    String lambda(JCLambda l) {
      String params = l.params.stream().map(p -> local(p.sym) + ": " + type(p.type)).collect(Collectors.joining(", "));
      if (l.body instanceof JCExpression e) return "(" + params + ") => " + expr(e);
      StringBuilder before = out;
      out = new StringBuilder();
      block((JCBlock) l.body);
      String body = out.toString();
      out = before;
      return "(" + params + ") => " + body;
    }

    String memberReference(JCMemberReference r) {
      report.add("method reference in " + module.pde);
      return "(...args) => " + expr(r.expr) + "." + r.name + "(...args)";
    }

    String newClass(JCNewClass n) {
      ClassSymbol c = (ClassSymbol) n.clazz.type.tsym;
      if (n.def != null) return anonymous(n, c);
      String name = c.getQualifiedName().toString();
      if (types.isSubtype(n.type, types.erasure(n.type)) && c.getQualifiedName().toString().startsWith("java.") && isThrowable(c)) return "new Error(" + args(n.args, n.constructor) + ")";
      boolean copies = n.args.nonEmpty() && !isNumber(n.args.head.type);
      switch (name) {
        case "java.util.ArrayList", "java.util.LinkedList", "java.util.ArrayDeque", "processing.data.FloatList", "processing.data.IntList", "processing.data.StringList", "java.util.concurrent.CopyOnWriteArrayList", "java.util.concurrent.ConcurrentLinkedQueue":
          return copies ? "[..." + expr(n.args.head) + "]" : "[]";
        case "java.util.HashMap", "java.util.TreeMap", "java.util.LinkedHashMap", "java.util.concurrent.ConcurrentHashMap":
          return copies ? "new Map(" + expr(n.args.head) + ")" : "new Map()";
        case "java.util.HashSet", "java.util.TreeSet", "java.util.LinkedHashSet": return copies ? "new Set(" + expr(n.args.head) + ")" : "new Set()";
        case "java.util.Random": return "new " + compat("JavaRandom") + "(" + args(n.args, n.constructor) + ")";
        case "java.lang.StringBuilder": return "new " + compat("StringBuilder") + "(" + (isNumber(n.args.isEmpty() ? n.type : n.args.head.type) ? "" : args(n.args, n.constructor)) + ")";
        default:
      }
      String args = args(n.args, n.constructor);
      if (needsOuter.contains(c)) {
        String path = "this";
        for (ClassSymbol e : classes) {
          if (e == c.owner || e.isSubClass(c.owner, types)) break;
          if (e.name.isEmpty()) { path = "self"; selfNeeded = true; } else path += ".outer";
        }
        args = args.isEmpty() ? path : path + ", " + args;
      }
      return "new " + type(n.clazz.type) + "(" + args + ")";
    }

    boolean isThrowable(ClassSymbol c) {
      for (Type t = c.type; t != null && t.tsym != null; t = types.supertype(t)) if (t.tsym.getQualifiedName().contentEquals("java.lang.Throwable")) return true;
      return false;
    }

    String anonymous(JCNewClass n, ClassSymbol base) {
      StringBuilder before = out;
      out = new StringBuilder();
      String text;
      if (functionTypes.contains(base) || isJavaFunction(base)) {
        JCMethodDecl only = (JCMethodDecl) n.def.defs.stream().filter(d -> d instanceof JCMethodDecl m && !m.sym.isConstructor()).findFirst().get();
        // An arrow keeps `this`, which is what the names inside mean anyway.
        out.append("(").append(String.join(", ", params(only))).append(") => ");
        classes.push(new ArrowScope(n.def.sym));
        block(only.body);
        classes.pop();
        text = out.toString().replace("self.", "this.");
      } else {
        out.append("new (");
        classBody(n.def, "");
        out.append(")(").append(args(n.args, n.constructor)).append(")");
        text = out.toString();
      }
      out = before;
      return text;
    }

    // Marks an anonymous class written as an arrow function: it adds no `this`.
    static class ArrowScope extends ClassSymbol { ArrowScope(ClassSymbol c) { super(0, c.name, c.type, c.owner); } }

    String newArray(JCNewArray a) {
      if (a.elems != null) return arrayLiteral(a, a.type);
      List<JCExpression> sizes = a.dims;
      Type element = a.type;
      for (int i = 0; i < sizes.size(); i++) element = ((Type.ArrayType) element).elemtype;
      String inner = flat(element, expr(sizes.get(sizes.size() - 1)));
      for (int i = sizes.size() - 2; i >= 0; i--) inner = "Array.from({ length: " + expr(sizes.get(i)) + " }, () => " + inner + ")";
      return inner;
    }

    String typed(Type element) {
      return switch (element.getTag()) {
        case FLOAT -> "Float32Array"; case DOUBLE, LONG -> "Float64Array"; case INT -> "Int32Array"; case SHORT -> "Int16Array"; case BYTE -> "Int8Array"; default -> null;
      };
    }

    String flat(Type element, String size) {
      String typed = typed(element);
      if (typed != null) return "new " + typed + "(" + size + ")";
      return "new Array<" + type(element) + ">(" + size + ").fill(" + zero(element) + ")";
    }

    String arrayLiteral(JCNewArray a, Type kind) {
      Type element = kind instanceof Type.ArrayType t ? t.elemtype : ((Type.ArrayType) a.type).elemtype;
      String items = a.elems.stream().map(x -> value(x, element)).collect(Collectors.joining(", "));
      String typed = typed(element);
      return typed != null ? typed + ".of(" + items + ")" : "[" + items + "]";
    }

    String zero(Type t) {
      return switch (t.getTag()) { case BOOLEAN -> "false"; case CHAR -> "'\\0'"; case INT, LONG, SHORT, BYTE, FLOAT, DOUBLE -> "0"; default -> "null"; };
    }

    boolean isShortened(JCAssignOp a) { return isInteger(a.lhs.type) && !isChar(a.lhs.type); }

    String assignOp(JCAssignOp a) {
      String op = a.operator.name.toString();
      String right = value(a.rhs, isString(a.lhs.type) ? null : plain(a.lhs.type));
      if (isString(a.lhs.type)) return expr(a.lhs) + " += " + inText(a.rhs);
      if (plain(a.lhs.type).getTag() == TypeTag.BOOLEAN) {
        String left = expr(a.lhs);
        return switch (op) { case "|" -> left + " = " + atomText(a.rhs) + " || " + left; case "&" -> left + " = " + atomText(a.rhs) + " && " + left; default -> left + " = " + left + " !== " + atomText(a.rhs); };
      }
      boolean foreign = isForeign(a.lhs);
      boolean shorten = isShortened(a) && (isReal(a.rhs.type) || op.equals("/"));
      boolean wraps = plain(a.lhs.type).getTag() == TypeTag.INT && op.equals("*") && isBig(a.rhs);
      String left = expr(a.lhs);
      if (shorten || foreign || wraps) {
        String wrapped = "(" + right + ")";
        if (a.rhs instanceof JCIdent || a.rhs instanceof JCLiteral || a.rhs instanceof JCMethodInvocation || a.rhs instanceof JCParens || a.rhs instanceof JCFieldAccess) wrapped = right;
        String sum = wraps ? "Math.imul(" + left + ", " + right + ")" : left + " " + op + " " + wrapped;
        if (shorten) sum = lib("int") + "(" + sum + ")";
        return foreign ? setter(a.lhs, sum) : left + " = " + sum;
      }
      return left + " " + op + "= " + right;
    }

    String atomText(JCExpression e) { return e instanceof JCBinary ? "(" + expr(e) + ")" : expr(e); }

    String unary(JCUnary u) {
      String op = u.operator.name.toString();
      if (op.endsWith("!")) {
        String text = expr(u.arg);
        boolean compares = !(u.arg instanceof JCParens) && text.contains(" === ") && u.arg instanceof JCMethodInvocation;
        if (compares && text.indexOf(" === ") == text.lastIndexOf(" === ")) return text.replace(" === ", " !== ");
        return "!" + (compares ? "(" + text + ")" : atom(u.arg));
      }
      if (op.equals("++") || op.equals("--")) {
        if (isForeign(u.arg)) return setter(u.arg, expr(u.arg) + " " + op.charAt(0) + " 1");
        if (isChar(u.arg.type)) report.add("char " + op + " in " + module.pde);
        boolean before = u.getKind().name().startsWith("PREFIX");
        return before ? op + expr(u.arg) : expr(u.arg) + op;
      }
      if (op.contains("~")) return "~" + atom(u.arg);
      String arg = code(u.arg);
      if (op.contains("-")) return arg.startsWith("-") ? "-(" + arg + ")" : "-" + (u.arg instanceof JCBinary ? "(" + arg + ")" : arg);
      return arg;
    }

    boolean isBig(JCExpression e) {
      Object constant = e.type.constValue();
      if (constant instanceof Number n && Math.abs(n.longValue()) >= BIG_FACTOR) return true;
      e = TreeInfo.skipParens(e);
      return e instanceof JCBinary b && isInteger(b.type) && (b.operator.name.contentEquals("^") || isBig(b.lhs) || isBig(b.rhs));
    }

    // One side of a text +: numbers must read as Java writes them (2.0, not 2).
    String inText(JCExpression e) {
      if (isString(e.type) || isChar(e.type)) return e instanceof JCConditional || e instanceof JCBinary b && !isString(b.type) ? "(" + expr(e) + ")" : expr(e);
      if (isReal(e.type)) return compat("floatText") + "(" + expr(e) + ")";
      return e instanceof JCBinary || e instanceof JCConditional ? "(" + expr(e) + ")" : expr(e);
    }

    String binary(JCBinary b) {
      String op = b.operator.name.toString();
      if (isString(b.type)) return inText(b.lhs) + " + " + inText(b.rhs);
      if (op.equals("==") || op.equals("!=")) {
        boolean mixed = isPrimitiveChar(b.lhs) != isPrimitiveChar(b.rhs) && !isNull(b.lhs) && !isNull(b.rhs);
        String left = mixed ? code(b.lhs) : expr(b.lhs), right = mixed ? code(b.rhs) : expr(b.rhs);
        // `== null` also covers undefined, which a missing array item gives.
        if (isNull(b.lhs) || isNull(b.rhs)) return left + " " + op + " " + right;
        return left + " " + op + "= " + right;
      }
      if (plain(b.lhs.type).getTag() == TypeTag.BOOLEAN) {
        if (op.equals("&&") || op.equals("||")) return logic(b.lhs, op) + " " + op + " " + logic(b.rhs, op);
        if (op.equals("^")) return atomText(b.lhs) + " !== " + atomText(b.rhs);
        return atomText(b.lhs) + " " + op + op + " " + atomText(b.rhs);
      }
      String left = code(b.lhs), right = code(b.rhs);
      TypeTag tag = plain(b.type).getTag();
      if (tag == TypeTag.LONG && "<< >> >>> & | ^".contains(op)) report.add("long bit operation in " + module.pde + ": " + b);
      if (op.equals("/") && isInteger(b.type)) return lib("int") + "(" + left + " / " + right + ")";
      if (op.equals("*") && tag == TypeTag.INT && (isBig(b.lhs) || isBig(b.rhs))) return "Math.imul(" + left + ", " + right + ")";
      if ((op.equals("+") || op.equals("-")) && tag == TypeTag.INT && (left.contains("Math.imul(") || right.contains("Math.imul("))) return "((" + left + " " + op + " " + right + ") | 0)";
      return left + " " + op + " " + right;
    }

    String logic(JCExpression e, String op) { return expr(e); }
    boolean isNull(JCExpression e) { return TreeInfo.skipParens(e) instanceof JCLiteral l && l.value == null; }
    boolean isPrimitiveChar(JCExpression e) { return !isNull(e) && isChar(e.type); }

    String cast(JCTypeCast t) {
      Type to = t.type, from = t.expr.type;
      if (isNumber(to) && isNumber(from)) {
        String inner = code(t.expr);
        TypeTag tag = plain(to).getTag();
        if (tag == TypeTag.CHAR) return isChar(from) ? inner : "String.fromCharCode(" + inner + ")";
        if (tag == TypeTag.BYTE) return "((" + inner + ") << 24 >> 24)";
        if (isInteger(to) && isReal(from)) return lib("int") + "(" + strip(inner) + ")";
        if (tag == TypeTag.INT && plain(from).getTag() == TypeTag.LONG) return "(" + inner + " | 0)";
        return strip(inner) == inner && TreeInfo.skipParens(t.expr) instanceof JCBinary ? "(" + inner + ")" : inner;
      }
      return "(" + expr(t.expr) + " as " + type(to) + ")";
    }

    // (x + y) -> x + y, when the outer pair belongs together.
    static String strip(String s) {
      if (!s.startsWith("(") || !s.endsWith(")")) return s;
      int depth = 0;
      for (int i = 0; i < s.length(); i++) {
        if (s.charAt(i) == '(') depth++;
        if (s.charAt(i) == ')' && --depth == 0 && i < s.length() - 1) return s;
      }
      return s.substring(1, s.length() - 1);
    }

    // ── Java's own classes ──
    String listCall(JCFieldAccess f, String name, JCMethodInvocation c, Symbol s) {
      String on = atom(f.selected), a = args(c.args, s);
      return switch (name) {
        case "append", "push" -> on + ".push(" + a + ")";
        case "size" -> on + ".length";
        case "get" -> on + "[" + a + "]";
        case "set" -> on + "[" + expr(c.args.get(0)) + "] = " + expr(c.args.get(1));
        case "clear" -> on + ".length = 0";
        case "remove" -> on + ".splice(" + a + ", 1)[0]";
        case "hasValue" -> on + ".includes(" + a + ")";
        case "array" -> (((ClassSymbol) s.owner).name.toString().startsWith("Float") ? "Float32Array" : "Int32Array") + ".from(" + on + ")";
        default -> null;
      };
    }

    boolean isKind(Type t, String... names) {
      Type erased = types.erasure(t);
      for (String n : names) for (Type c : types.closure(erased)) if (c.tsym.getQualifiedName().contentEquals(n)) return true;
      return false;
    }

    String javaCall(JCFieldAccess f, String name, JCMethodInvocation c, Symbol s, String owner) {
      String a = args(c.args, s);
      String first = c.args.isEmpty() ? "" : expr(c.args.head);
      if (s.isStatic()) {
        switch (owner) {
          case "java.lang.Math", "java.lang.StrictMath":
            if (name.equals("round")) return "Math.round(" + a + ")";
            if (name.equals("toRadians")) return lib("radians") + "(" + a + ")";
            if (name.equals("toDegrees")) return lib("degrees") + "(" + a + ")";
            if (name.equals("floorMod") || name.equals("floorDiv")) return compat(name) + "(" + a + ")";
            if (name.equals("signum")) return "Math.sign(" + a + ")";
            return "Math." + name + "(" + a + ")";
          case "java.lang.Integer", "java.lang.Long": return switch (name) { case "parseInt", "parseLong", "valueOf" -> compat("parseInteger") + "(" + a + ")"; case "toString" -> "String(" + a + ")"; case "toHexString" -> "(" + first + " >>> 0).toString(16)"; case "max", "min" -> "Math." + name + "(" + a + ")"; case "compare" -> "(" + atom(c.args.head) + " - " + atom(c.args.get(1)) + ")"; case "bitCount" -> compat("bitCount") + "(" + a + ")"; default -> null; };
          case "java.lang.Float", "java.lang.Double": return switch (name) { case "parseFloat", "parseDouble", "valueOf" -> compat("parseReal") + "(" + a + ")"; case "isNaN" -> "Number.isNaN(" + a + ")"; case "isInfinite" -> "!Number.isFinite(" + a + ")"; case "isFinite" -> "Number.isFinite(" + a + ")"; case "compare" -> "(" + atom(c.args.head) + " - " + atom(c.args.get(1)) + ")"; case "max", "min" -> "Math." + name + "(" + a + ")"; case "toString" -> compat("floatText") + "(" + a + ")"; default -> null; };
          case "java.lang.String": return switch (name) { case "format" -> compat("format") + "(" + a + ")"; case "valueOf" -> isReal(c.args.head.type) ? compat("floatText") + "(" + a + ")" : "String(" + a + ")"; case "join" -> isKind(c.args.get(1).type, "java.lang.Iterable") || c.args.get(1).type instanceof Type.ArrayType ? expr(c.args.get(1)) + ".join(" + first + ")" : null; default -> null; };
          case "java.lang.System": return switch (name) { case "arraycopy" -> compat("arraycopy") + "(" + a + ")"; case "nanoTime" -> compat("nanoTime") + "()"; case "currentTimeMillis" -> "Date.now()"; case "getenv", "getProperty" -> compat(name) + "(" + a + ")"; default -> null; };
          case "java.util.Arrays": return switch (name) {
            case "fill" -> c.args.size() == 2 ? first + ".fill(" + expr(c.args.get(1)) + ")" : first + ".fill(" + expr(c.args.get(3)) + ", " + expr(c.args.get(1)) + ", " + expr(c.args.get(2)) + ")";
            case "asList" -> c.args.size() == 1 && c.args.head.type instanceof Type.ArrayType ? expr(c.args.head) : "[" + a + "]";
            case "sort" -> c.args.size() == 1 ? (typed(((Type.ArrayType) c.args.head.type).elemtype) != null ? first + ".sort()" : first + ".sort()") : c.args.size() == 2 ? first + ".sort(" + expr(c.args.get(1)) + ")" : compat("sortRange") + "(" + a + ")";
            case "copyOf" -> compat("copyOf") + "(" + a + ")"; case "copyOfRange" -> first + ".slice(" + expr(c.args.get(1)) + ", " + expr(c.args.get(2)) + ")";
            case "equals" -> compat("arraysEqual") + "(" + a + ")"; case "toString" -> compat("listText") + "(" + a + ")"; case "hashCode" -> compat("arrayHash") + "(" + a + ")"; default -> null; };
          case "java.util.Collections": return switch (name) { case "sort" -> first + ".sort(" + (c.args.size() > 1 ? expr(c.args.get(1)) : "") + ")"; case "shuffle" -> compat("shuffle") + "(" + a + ")"; case "swap" -> compat("swap") + "(" + a + ")"; case "reverse" -> first + ".reverse()"; case "emptyList" -> "[]"; case "synchronizedList", "synchronizedMap", "unmodifiableList", "unmodifiableMap" -> first; default -> null; };
          case "java.lang.Character": return switch (name) { case "toLowerCase" -> first + ".toLowerCase()"; case "toUpperCase" -> first + ".toUpperCase()"; default -> compat(name) + "(" + a + ")"; };
          case "java.lang.Boolean": return name.equals("parseBoolean") ? "(" + first + " === 'true')" : null;
          default: return null;
        }
      }
      String on = f.selected == null ? "" : atom(f.selected);
      Type t = f.selected.type;
      if (name.equals("clone") && c.args.isEmpty()) return on + ".slice()";
      if (isString(t)) return switch (name) {
        case "length" -> on + ".length"; case "charAt" -> on + ".charAt(" + a + ")"; case "equals" -> on + " === " + first; case "equalsIgnoreCase" -> on + ".toLowerCase() === " + atom(c.args.head) + ".toLowerCase()";
        case "isEmpty" -> on + ".length === 0"; case "contains" -> on + ".includes(" + a + ")"; case "replace" -> on + ".replaceAll(" + a + ")";
        case "replaceAll" -> on + ".replace(new RegExp(" + first + ", 'g'), " + expr(c.args.get(1)) + ")"; case "replaceFirst" -> on + ".replace(new RegExp(" + first + "), " + expr(c.args.get(1)) + ")";
        case "split" -> compat("splitText") + "(" + on + ", " + a + ")"; case "matches" -> "new RegExp('^(?:' + " + first + " + ')$').test(" + on + ")"; case "hashCode" -> compat("textHash") + "(" + on + ")";
        case "toCharArray" -> on + ".split('')"; case "compareTo" -> compat("compareText") + "(" + on + ", " + first + ")"; case "strip" -> on + ".trim()"; case "indexOf", "lastIndexOf" -> on + "." + name + "(" + expr(c.args.head) + (c.args.size() > 1 ? ", " + expr(c.args.get(1)) : "") + ")"; case "repeat", "trim", "startsWith", "endsWith", "substring", "toLowerCase", "toUpperCase" -> on + "." + name + "(" + (name.startsWith("to") ? "" : a) + ")";
        case "isBlank" -> on + ".trim().length === 0"; case "toString" -> on; default -> null; };
      if (isKind(t, "java.util.Map.Entry")) return switch (name) { case "getKey" -> on + "[0]"; case "getValue" -> on + "[1]"; default -> null; };
      if (isKind(t, "java.util.Map")) return switch (name) {
        case "get" -> "(" + on + ".get(" + a + ") ?? null)"; case "put" -> on + ".set(" + a + ")"; case "containsKey" -> on + ".has(" + a + ")"; case "remove" -> on + ".delete(" + a + ")"; case "size" -> on + ".size"; case "isEmpty" -> "(" + on + ".size === 0)";
        case "keySet" -> on + ".keys()"; case "values" -> on + ".values()"; case "entrySet" -> on; case "clear" -> on + ".clear()"; case "getOrDefault" -> "(" + on + ".get(" + first + ") ?? " + expr(c.args.get(1)) + ")"; default -> null; };
      if (isKind(t, "java.util.Set")) return switch (name) { case "add" -> compat("addNew") + "(" + on + ", " + a + ")"; case "contains" -> on + ".has(" + a + ")"; case "remove" -> on + ".delete(" + a + ")"; case "size" -> on + ".size"; case "isEmpty" -> "(" + on + ".size === 0)"; case "clear" -> on + ".clear()"; default -> null; };
      if (isKind(t, "java.util.Collection")) {
        boolean byIndex = c.args.nonEmpty() && c.args.head.type.getTag() == TypeTag.INT;
        return switch (name) {
          case "get" -> on + "[" + a + "]"; case "size" -> on + ".length"; case "isEmpty" -> "(" + on + ".length === 0)"; case "clear" -> on + ".length = 0";
          case "add" -> c.args.size() == 1 ? on + ".push(" + a + ")" : on + ".splice(" + first + ", 0, " + expr(c.args.get(1)) + ")"; case "addLast", "offer", "offerLast" -> on + ".push(" + a + ")"; case "addFirst", "push", "offerFirst" -> on + ".unshift(" + a + ")";
          case "set" -> on + "[" + first + "] = " + expr(c.args.get(1)); case "addAll" -> on + ".push(..." + first + ")"; case "contains" -> on + ".includes(" + a + ")"; case "indexOf" -> on + ".indexOf(" + a + ")";
          case "remove" -> c.args.isEmpty() ? on + ".shift()" : byIndex ? on + ".splice(" + a + ", 1)[0]" : compat("removeItem") + "(" + on + ", " + a + ")"; case "poll", "pollFirst", "removeFirst", "pop" -> on + ".shift()"; case "pollLast", "removeLast" -> on + ".pop()";
          case "peek", "peekFirst", "getFirst" -> on + "[0]"; case "peekLast", "getLast" -> on + "[" + on + ".length - 1]"; case "sort" -> on + ".sort(" + a + ")"; case "removeIf" -> compat("removeIf") + "(" + on + ", " + a + ")";
          case "toArray" -> on + ".slice()"; case "forEach" -> on + ".forEach(" + a + ")"; case "subList" -> on + ".slice(" + a + ")"; default -> null; };
      }
      if (owner.equals("java.lang.Object") || name.equals("equals")) return switch (name) {
        case "getClass" -> compat("classOf") + "(" + on + ")"; case "equals" -> on + " === " + first; case "toString" -> "String(" + on + ")"; default -> null; };
      if (owner.equals("java.lang.Class")) return switch (name) { case "getSimpleName", "getName" -> on + ".name"; default -> null; };
      if (isKind(t, "java.lang.Number", "java.lang.Boolean")) return name.endsWith("Value") ? on : null;
      if (isKind(t, "java.lang.Enum")) return switch (name) { case "name", "toString" -> on; default -> null; };
      if (isKind(t, "java.lang.Throwable")) return switch (name) { case "getMessage" -> on + ".message"; case "printStackTrace" -> "console.error(" + on + ")"; default -> null; };
      return null;
    }

    // ── Types ──
    String type(Type t) {
      if (t == null) return "any";
      switch (t.getTag()) {
        case VOID: return "void";
        case BOOLEAN: return "boolean";
        case CHAR: return "string";
        case INT, LONG, SHORT, BYTE, FLOAT, DOUBLE: return "number";
        case ARRAY: {
          Type element = ((Type.ArrayType) t).elemtype;
          String typed = typed(element);
          return typed != null ? typed : type(element) + "[]";
        }
        case TYPEVAR: return t.tsym.name.toString();
        case WILDCARD: return "any";
        default:
      }
      ClassSymbol c = (ClassSymbol) t.tsym;
      String name = c.getQualifiedName().toString();
      List<String> of = t.getTypeArguments().stream().map(this::type).toList();
      switch (name) {
        case "java.lang.String", "java.lang.Character", "java.lang.CharSequence": return "string";
        case "java.lang.Integer", "java.lang.Float", "java.lang.Double", "java.lang.Long", "java.lang.Number", "java.lang.Short", "java.lang.Byte": return "number";
        case "java.lang.Boolean": return "boolean";
        case "java.lang.Object": return "any";
        case "java.lang.Runnable": return "() => void";
        case "java.util.ArrayList", "java.util.List", "java.util.LinkedList", "java.util.ArrayDeque", "java.util.Deque", "java.util.Queue", "java.util.Collection", "java.util.concurrent.CopyOnWriteArrayList", "java.util.concurrent.ConcurrentLinkedQueue": return (of.isEmpty() ? "any" : of.get(0).contains("=>") ? "(" + of.get(0) + ")" : of.get(0)) + "[]";
        case "java.util.HashMap", "java.util.Map", "java.util.TreeMap", "java.util.LinkedHashMap", "java.util.concurrent.ConcurrentHashMap": return "Map<" + (of.isEmpty() ? "any, any" : String.join(", ", of)) + ">";
        case "java.util.HashSet", "java.util.Set", "java.util.TreeSet", "java.util.LinkedHashSet": return "Set<" + (of.isEmpty() ? "any" : of.get(0)) + ">";
        case "java.util.Map.Entry": return "[" + String.join(", ", of) + "]";
        case "java.util.Comparator": return "(a: " + of.get(0) + ", b: " + of.get(0) + ") => number";
        case "java.util.Random": return compat("JavaRandom");
        case "java.lang.StringBuilder": return compat("StringBuilder");
        case "java.lang.Class": return "any";
        case "processing.data.FloatList", "processing.data.IntList": return "number[]";
        case "processing.data.StringList": return "string[]";
        default:
      }
      if (isThrowable(c)) return "Error";
      if (c == sketch || name.equals("processing.core.PApplet")) { return "typeof app"; }
      if (name.startsWith("processing.")) return lib(c.name.toString());
      if (classDecls.containsKey(c)) {
        Module home = moduleOf.get(c);
        String own = className(c);
        if (home != module && home != null) module.use(home.path.equals("-") ? "src/core/app" : home.path, own);
        return own + (of.isEmpty() ? "" : "<" + String.join(", ", of) + ">");
      }
      if (!name.startsWith("java.")) return lib(c.name.toString());
      report.add("java type kept: " + name + " in " + module.pde);
      return c.name.toString();
    }
  }
}
