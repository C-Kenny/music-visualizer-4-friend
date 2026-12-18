#!/usr/bin/env bash
# Simulate asynchronous NEWT dispatch without opening a desktop window.
set -euo pipefail
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cat > "$tmp/GLWindow.java" <<'JAVA'
package com.jogamp.newt.opengl;
public class GLWindow {
  public Runnable pending;
  public int x,y,w,h;
  public boolean reject, fail, pointer;
  public GLWindow getScreen(){return this;}
  public GLWindow getDisplay(){return this;}
  public GLWindow getEDTUtil(){return this;}
  public boolean invoke(boolean wait, Runnable job){
    assert !wait && pending == null;
    if(reject) return false;
    pending=job;
    return true;
  }
  public void dispatch(){Runnable job=pending; pending=null; job.run();}
  public void setPosition(int a,int b){x=a;y=b;}
  public void setSize(int a,int b){
    if(fail) throw new RuntimeException("ConfigureNotify");
    w=a;h=b;
  }
  public void setPointerVisible(boolean visible){pointer=visible;}
}
JAVA
sourceFile=Music_Visualizer_CK/src/core/DisplayManager.pde
{
  grep '^import ' "$sourceFile"
  cat <<'JAVA'
class Fullscreen {
  Fullscreen surface=this;
  com.jogamp.newt.opengl.GLWindow window=new com.jogamp.newt.opengl.GLWindow();
  Object getNative(){return window;}
  int saves;
  void saveStrings(String path,String[] data){saves++;}
  String[] loadStrings(String path){return null;}
  String userDataPath(String name){return name;}
  void println(String msg){}
JAVA
  sed '/^import /d' "$sourceFile"
  cat <<'JAVA'
  void check(){
    DisplayManager manager=new DisplayManager(){
      Rectangle[] displays(){return new Rectangle[]{new Rectangle(100,20,1600,800)};}
    };
    manager.toggleFullscreen();
    assert manager.fullscreen && manager.moving && window.w==0 && saves==0;
    manager.toggleFullscreen();
    window.dispatch();
    assert manager.fullscreen && !manager.moving && saves==1;
    assert window.w==1600 && window.h==800 && window.x==100 && !window.pointer;
    window.fail=true;
    manager.toggleFullscreen();
    window.dispatch();
    assert manager.fullscreen && !manager.moving && saves==1;
    window.fail=false;
    window.reject=true;
    manager.toggleFullscreen();
    assert manager.fullscreen && !manager.moving && saves==1;
    window.reject=false;
    manager.toggleFullscreen();
    window.dispatch();
    assert !manager.fullscreen && window.pointer && saves==2;
    assert window.w==1200 && window.h==600 && window.x==300 && window.y==120;
  }
  public static void main(String[] args){new Fullscreen().check();}
}
JAVA
} > "$tmp/Fullscreen.java"
javac -d "$tmp" "$tmp"/*.java
java -ea -Djava.awt.headless=true -cp "$tmp" Fullscreen
echo "Fullscreen queue and failure checks passed"
