package org.holon.fixture;

import android.app.*;
import android.graphics.*;
import android.os.*;
import android.view.*;
import android.widget.*;

/** No permissions, storage or network. A counter is the only effect. */
public class Fixture extends Activity {
    private int effects;
    private LinearLayout column;
    private TextView title;
    private Button button(String label, Runnable run) {
        Button button=new Button(this);
        button.setText(label);
        button.setAllCaps(false);
        button.setOnClickListener(v->run.run());
        column.addView(button);
        return button;
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        ScrollView scroll=new ScrollView(this);
        column=new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setPadding(28,120,28,120);
        scroll.addView(column);
        setContentView(scroll);
        title=new TextView(this);
        title.setText("Effects 0");
        column.addView(title);
        Runnable record=()->title.setText("Effects "+(++effects));
        button("Details",record).setOnLongClickListener(v -> { record.run(); return true; });
        button("Details",record);
        EditText amount=new EditText(this);
        amount.setHint("Reading");
        amount.setText("78");
        column.addView(amount);
        Button target=button("Confirm reading",record);
        button("Change row after 2 seconds",()->target.postDelayed(()->{
            amount.setText("79");
            target.setText("Different row");
        },2000));
        button("Dialog",()->new AlertDialog.Builder(this).setTitle("Another window")
                .setPositiveButton("Details",(d,i)->record.run()).setNegativeButton("Back",null).show());
        column.addView(new View(this) {
            @Override protected void onDraw(Canvas c) {
                Paint p=new Paint();
                p.setColor(Color.CYAN);
                p.setTextSize(42);
                c.drawText("Canvas only",16,64,p);
            }
        },-1,96);
        ListView list=new ListView(this);
        String[] rows=new String[80];
        for(int i=0;i<rows.length;i++) rows[i]="Pack "+i;
        list.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_list_item_1,rows));
        list.setOnItemClickListener((a,v,pos,id)->record.run());
        column.addView(list,-1,440);
    }
}
